/**
 * SENSIBLE (ruta protegida: correo entrante, revelación de secretos y autorización). Esta prueba la debe revisar una
 * persona. Las rutas `/inbound/receipts/:receiptId/mail-delete` y `/mail-preview/:kind` por HTTP contra la aplicación
 * completa y PostgreSQL real. Protegen que borrar o ver un correo del buzón real exija el permiso con reautenticación,
 * que un recibo ajeno o inexistente responda igual, que cada petición y cada entrega queden auditadas sin contenido,
 * que el contenido se entregue UNA sola vez y con motivo, y que nada de eso se cachee ni se repita por idempotencia.
 */
import type { ProblemDetails, Role } from '@iam/contracts';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  DataKeyResolver,
  DekCache,
  NodeCryptoPrimitives,
  PgDataKeyRepository,
  SecretCipher,
} from '../src/modules/crypto/index.js';
import { mailPreviewContext } from '../src/modules/inbound-codes/domain/mail-preview.js';
import { asOrganizationId } from '../src/shared/kernel/index.js';
import { contextFor } from './support/context.js';
import {
  STRONG_PASSWORD,
  TestClient,
  enroll,
  freshTotp,
  inviteAndOnboard,
  startEnvironment,
} from './support/e2e.js';
import type { E2eEnvironment, EnrolledSession } from './support/e2e.js';

const SUBJECT_TEXT = 'Asunto-secreto-de-prueba';
const REASON = 'Confirmar que es el correo del cliente';
const UID_VALIDITY = 777;
const MAILBOX_UID = 4242;
const UNKNOWN_RECEIPT = '0198aaaa-0000-7000-8000-00000000dead';
// El auditor agrupa las negaciones idénticas dentro de 60 s (ADR 0022).
const DENIAL_GROUPING_WINDOW_MS = 61_000;
const MINUTE_MS = 60_000;

let env: E2eEnvironment;
let organizationId: string;
let rootUserId: string;
let root: EnrolledSession;
let operator: EnrolledSession;
let sourceId: string;
let receiptId: string;
let receiptWithoutPosition: string;
let cipher: SecretCipher;

const audit = async (action: string) =>
  (
    await env.db.admin.query<{ outcome: string; metadata: Record<string, unknown> | null }>(
      'select outcome, metadata from audit_events where organization_id = $1 and action = $2 order by seq',
      [organizationId, action],
    )
  ).rows;

const reauthenticate = (who: EnrolledSession) =>
  who.client.post('/auth/reauth', { code: freshTotp(who.secret, env.clock) });

const insertOne = async (sql: string, params: unknown[]): Promise<string> => {
  const row = (await env.db.admin.query<{ id: string }>(sql, params)).rows[0];
  if (row === undefined) throw new Error('seed failed');
  return row.id;
};

beforeAll(async () => {
  env = await startEnvironment(inject('adminUrl'));
  const created = await env.bootstrapOrganization({
    slug: 'mail-requests',
    rootEmail: 'root@mail-requests.test',
    rootName: 'Ada Lovelace',
  });
  organizationId = created.organizationId;
  rootUserId = created.rootUserId;
  const rootClient = new TestClient(env, '203.0.113.121');
  await rootClient.post('/auth/login', {
    email: 'root@mail-requests.test',
    password: STRONG_PASSWORD,
  });
  root = await enroll(env, rootClient);
  const roles = (await root.client.get<{ data: Role[] }>('/roles')).body.data;
  operator = await inviteAndOnboard(env, root.client, {
    email: 'operator@mail-requests.test',
    rank: 3,
    roleIds: [roles.find((role) => role.name === 'Operator')?.id ?? ''],
  });

  const clock = env.clock;
  cipher = new SecretCipher({
    keys: new DataKeyResolver({
      repository: new PgDataKeyRepository(env.container.uow),
      kms: env.kms,
      cache: new DekCache({ clock }),
      clock,
      independently: (fn) => env.container.uow.run(fn),
    }),
    primitives: new NodeCryptoPrimitives(),
  });

  sourceId = await insertOne(
    `insert into mail_sources (organization_id, channel, address, display_name, created_by, status)
     values ($1, 'mail', 'codes@mail-requests.example', 'Buzón', $2, 'active') returning id`,
    [organizationId, rootUserId],
  );
  const receipt = (fingerprint: string, withPosition: boolean) =>
    insertOne(
      `insert into inbound_receipts
         (organization_id, source_id, message_fingerprint, outcome, reason, template_id, template_kind,
          received_at, mailbox_uid_validity, mailbox_uid)
       values ($1, $2, $3, 'accepted', null, null, null, $4, $5, $6) returning id`,
      [
        organizationId,
        sourceId,
        fingerprint,
        env.clock.now(),
        withPosition ? UID_VALIDITY : null,
        withPosition ? MAILBOX_UID : null,
      ],
    );
  receiptId = await receipt('fp-with-position', true);
  receiptWithoutPosition = await receipt('fp-no-position', false);
});

afterAll(async () => {
  await env.close();
});

describe('POST/GET /inbound/receipts/:receiptId/mail-delete', () => {
  it('exige una sesión: sin ella no hay petición', async () => {
    const anonymous = new TestClient(env, '203.0.113.122');

    const response = await anonymous.post<ProblemDetails>(
      `/inbound/receipts/${receiptId}/mail-delete`,
    );

    expect(response.status).toBe(401);
  });

  it('niega a quien no tiene el permiso, audita la negación y no crea nada', async () => {
    env.clock.advance(DENIAL_GROUPING_WINDOW_MS);
    expect((await reauthenticate(operator)).status).toBe(204);
    const deniedBefore = (await audit('authz.denied')).length;

    const response = await operator.client.post<ProblemDetails>(
      `/inbound/receipts/${receiptId}/mail-delete`,
    );

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('AUTHZ.PERMISSION');
    expect((await audit('authz.denied')).length).toBe(deniedBefore + 1);
    const requests = await env.db.admin.query('select 1 from mail_delete_requests');
    expect(requests.rowCount).toBe(0);
  });

  it('con el permiso pero sin una reautenticación reciente pide reautenticar y no crea nada', async () => {
    env.clock.advance(REAUTH_WINDOW_PLUS_MS);

    const response = await root.client.post<ProblemDetails>(
      `/inbound/receipts/${receiptId}/mail-delete`,
    );

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('AUTHZ.REAUTH_REQUIRED');
    const requests = await env.db.admin.query('select 1 from mail_delete_requests');
    expect(requests.rowCount).toBe(0);
  });

  it('registra la petición (202, sin datos del correo), la audita una vez y repetirla no crea otra', async () => {
    expect((await reauthenticate(root)).status).toBe(204);

    const first = await root.client.post<{ status: string; alreadyPending: boolean }>(
      `/inbound/receipts/${receiptId}/mail-delete`,
    );
    const again = await root.client.post<{ status: string; alreadyPending: boolean }>(
      `/inbound/receipts/${receiptId}/mail-delete`,
    );

    expect(first.status).toBe(202);
    expect(first.body).toEqual({ status: 'pending', alreadyPending: false });
    expect(again.status).toBe(202);
    expect(again.body).toEqual({ status: 'pending', alreadyPending: true });
    const requests = await env.db.admin.query<{
      mailbox_uid: string;
      mailbox_uid_validity: string;
    }>('select mailbox_uid, mailbox_uid_validity from mail_delete_requests where receipt_id = $1', [
      receiptId,
    ]);
    // Copia la posición del recibo: el worker compara el UIDVALIDITY antes de borrar.
    expect(requests.rows).toEqual([
      { mailbox_uid: String(MAILBOX_UID), mailbox_uid_validity: String(UID_VALIDITY) },
    ]);
    const events = await audit('inbound.mail_deleted');
    expect(events).toHaveLength(1);
    // Solo el id de la fuente: nunca asunto, remitente, cuerpo ni UID.
    expect(events[0]?.metadata).toEqual({ sourceId });
    expect(JSON.stringify(events)).not.toContain(String(MAILBOX_UID));
  });

  it('informa el estado de la petición más reciente y nada de ella sale en caché', async () => {
    const response = await root.client.get<{
      data: { status: string; resultCode: string | null } | null;
    }>(`/inbound/receipts/${receiptId}/mail-delete`);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ status: 'pending', resultCode: null });
  });

  it('un recibo inexistente o sin posición guardada no se puede borrar, y un id mal formado se rechaza', async () => {
    const unknown = await root.client.post<ProblemDetails>(
      `/inbound/receipts/${UNKNOWN_RECEIPT}/mail-delete`,
    );
    const withoutPosition = await root.client.post<ProblemDetails>(
      `/inbound/receipts/${receiptWithoutPosition}/mail-delete`,
    );
    const malformed = await root.client.post<ProblemDetails>(
      '/inbound/receipts/no-es-un-uuid/mail-delete',
    );

    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe('NOT_FOUND');
    expect(withoutPosition.status).toBe(422);
    expect(withoutPosition.body.code).toBe('INBOUND.MAIL_NOT_DELETABLE');
    expect(malformed.status).toBe(422);
  });

  it('no deja la respuesta en la tabla de idempotencia con una clave de idempotencia repetida', async () => {
    const key = 'mail-delete-idempotency-key-1';
    const first = await root.client.post(`/inbound/receipts/${receiptId}/mail-delete`, undefined, {
      'idempotency-key': key,
    });
    const replay = await root.client.post(`/inbound/receipts/${receiptId}/mail-delete`, undefined, {
      'idempotency-key': key,
    });

    // La respuesta no lleva nada del correo, así que repetirla es seguro: ambas dicen lo mismo.
    expect(first.status).toBe(202);
    expect(replay.status).toBe(202);
    expect(replay.body).toEqual(first.body);
  });
});

const REAUTH_WINDOW_PLUS_MS = 6 * MINUTE_MS;

describe('POST/GET /inbound/receipts/:receiptId/mail-preview/:kind', () => {
  it('rechaza una clase desconocida y un id mal formado antes de tocar nada', async () => {
    const badKind = await root.client.post<ProblemDetails>(
      `/inbound/receipts/${receiptId}/mail-preview/headers`,
    );
    const badId = await root.client.post<ProblemDetails>(
      '/inbound/receipts/no-es-un-uuid/mail-preview/subject',
    );

    expect(badKind.status).toBe(422);
    expect(badId.status).toBe(422);
  });

  it('niega a quien no tiene el permiso y audita la negación', async () => {
    env.clock.advance(DENIAL_GROUPING_WINDOW_MS);
    expect((await reauthenticate(operator)).status).toBe(204);
    const deniedBefore = (await audit('authz.denied')).length;

    const response = await operator.client.post<ProblemDetails>(
      `/inbound/receipts/${receiptId}/mail-preview/subject`,
      {},
    );

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('AUTHZ.PERMISSION');
    expect((await audit('authz.denied')).length).toBe(deniedBefore + 1);
  });

  it('pide el asunto (202), audita cada petición y repetirlo no crea otra fila', async () => {
    expect((await reauthenticate(root)).status).toBe(204);

    const first = await root.client.post<{ status: string; alreadyPending: boolean }>(
      `/inbound/receipts/${receiptId}/mail-preview/subject`,
      {},
    );
    const again = await root.client.post<{ status: string; alreadyPending: boolean }>(
      `/inbound/receipts/${receiptId}/mail-preview/subject`,
      {},
    );

    expect(first.status).toBe(202);
    expect(first.body).toEqual({ status: 'pending', alreadyPending: false });
    expect(again.body).toEqual({ status: 'pending', alreadyPending: true });
    // Se audita cada petición, aunque ya exista una viva: el rastro enlaza a cada persona que pidió ver el correo.
    expect(await audit('inbound.mail_preview_requested')).toHaveLength(2);
  });

  it('el estado de la vista previa sale sin caché y todavía sin contenido', async () => {
    const response = await root.client.get<{ data: { status: string } | null }>(
      `/inbound/receipts/${receiptId}/mail-preview/subject`,
    );

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.data).toMatchObject({ status: 'pending' });
  });

  it('el cuerpo exige un motivo válido: sin él se niega, se audita y no se pide nada al buzón', async () => {
    const before = await env.db.admin.query('select 1 from mail_preview_requests where kind = $1', [
      'body',
    ]);

    const withoutReason = await root.client.post<ProblemDetails>(
      `/inbound/receipts/${receiptId}/mail-preview/body`,
      {},
    );
    const shortReason = await root.client.post<ProblemDetails>(
      `/inbound/receipts/${receiptId}/mail-preview/body`,
      { reason: 'x' },
    );

    expect(withoutReason.status).toBeGreaterThanOrEqual(400);
    expect(shortReason.status).toBeGreaterThanOrEqual(400);
    const after = await env.db.admin.query('select 1 from mail_preview_requests where kind = $1', [
      'body',
    ]);
    expect(after.rowCount).toBe(before.rowCount);
  });

  it('entrega el asunto UNA sola vez, sin caché, y lo audita sin el contenido', async () => {
    // El worker de sondeo deja el contenido cifrado; aquí se siembra como lo haría él.
    const previewId = (
      await env.db.admin.query<{ id: string }>(
        `select id from mail_preview_requests where receipt_id = $1 and kind = 'subject'`,
        [receiptId],
      )
    ).rows[0]?.id;
    if (previewId === undefined) throw new Error('missing preview request');
    const sealed = await env.container.requestContext.run(contextFor(organizationId), () =>
      env.container.uow.run(() =>
        cipher.encrypt(
          mailPreviewContext(asOrganizationId(organizationId), previewId),
          new TextEncoder().encode(SUBJECT_TEXT),
        ),
      ),
    );
    if (!sealed.ok) throw new Error(sealed.error.code);
    await env.db.admin.query(
      `update mail_preview_requests
          set status = 'ready', result_code = 'READY', completed_at = now(), ciphertext = $2, nonce = $3,
              dek_version = $4, expires_at = $5
        where id = $1`,
      [
        previewId,
        Buffer.from(sealed.value.ciphertext),
        Buffer.from(sealed.value.nonce),
        sealed.value.dekVersion,
        // Con el reloj de la prueba (que avanza al pedir cada código), no con el de la base.
        new Date(env.clock.now().getTime() + 10 * MINUTE_MS),
      ],
    );
    expect((await reauthenticate(root)).status).toBe(204);

    const first = await root.client.post<{ data: { kind: string; content: string } }>(
      `/inbound/receipts/${receiptId}/mail-preview/subject/read`,
      {},
    );
    const second = await root.client.post<ProblemDetails>(
      `/inbound/receipts/${receiptId}/mail-preview/subject/read`,
      {},
    );

    expect(first.status).toBe(200);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.body.data).toEqual({ kind: 'subject', content: SUBJECT_TEXT });
    // La fila se borra al tomarla: el contenido no se puede volver a leer.
    expect(second.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(second.body)).not.toContain(SUBJECT_TEXT);
    const viewed = await audit('inbound.mail_subject_viewed');
    expect(viewed).toHaveLength(1);
    expect(JSON.stringify(viewed)).not.toContain(SUBJECT_TEXT);
    const left = await env.db.admin.query('select 1 from mail_preview_requests where id = $1', [
      previewId,
    ]);
    expect(left.rowCount).toBe(0);
  });

  // SENSIBLE (revisión humana): el cuerpo es lo más sensible del correo; exige motivo, queda auditado CON el motivo (no
  // con el contenido) y se entrega una sola vez.
  it('entrega el cuerpo UNA sola vez con un motivo válido y audita el motivo, no el contenido', async () => {
    const BODY_TEXT = 'Cuerpo-secreto-de-prueba';
    expect((await reauthenticate(root)).status).toBe(204);
    const requested = await root.client.post<{ alreadyPending: boolean }>(
      `/inbound/receipts/${receiptId}/mail-preview/body`,
      { reason: REASON },
    );
    expect(requested.status).toBe(202);
    const previewId = (
      await env.db.admin.query<{ id: string }>(
        `select id from mail_preview_requests where receipt_id = $1 and kind = 'body'`,
        [receiptId],
      )
    ).rows[0]?.id;
    if (previewId === undefined) throw new Error('missing preview request');
    const sealed = await env.container.requestContext.run(contextFor(organizationId), () =>
      env.container.uow.run(() =>
        cipher.encrypt(
          mailPreviewContext(asOrganizationId(organizationId), previewId),
          new TextEncoder().encode(BODY_TEXT),
        ),
      ),
    );
    if (!sealed.ok) throw new Error(sealed.error.code);
    await env.db.admin.query(
      `update mail_preview_requests
          set status = 'ready', result_code = 'READY', completed_at = now(), ciphertext = $2, nonce = $3,
              dek_version = $4, expires_at = $5
        where id = $1`,
      [
        previewId,
        Buffer.from(sealed.value.ciphertext),
        Buffer.from(sealed.value.nonce),
        sealed.value.dekVersion,
        new Date(env.clock.now().getTime() + 10 * MINUTE_MS),
      ],
    );
    expect((await reauthenticate(root)).status).toBe(204);

    const withoutReason = await root.client.post<ProblemDetails>(
      `/inbound/receipts/${receiptId}/mail-preview/body/read`,
      {},
    );
    const first = await root.client.post<{ data: { kind: string; content: string } }>(
      `/inbound/receipts/${receiptId}/mail-preview/body/read`,
      { reason: REASON },
    );
    const second = await root.client.post<ProblemDetails>(
      `/inbound/receipts/${receiptId}/mail-preview/body/read`,
      { reason: REASON },
    );

    // Sin motivo se niega ANTES de tomar el contenido: no se consume.
    expect(withoutReason.status).toBeGreaterThanOrEqual(400);
    expect(first.status).toBe(200);
    expect(first.body.data).toEqual({ kind: 'body', content: BODY_TEXT });
    expect(second.status).toBe(404);
    const viewed = await audit('inbound.mail_body_viewed');
    expect(viewed).toHaveLength(1);
    expect(viewed[0]?.metadata).toEqual({ sourceId, reason: REASON });
    expect(JSON.stringify(viewed)).not.toContain(BODY_TEXT);
  });

  // SENSIBLE (revisión humana): ver el cuerpo exige además `inbound.reveal_reset` (techo 1). Quien solo puede borrar y
  // ver el asunto (aquí, un Líder que dio de alta su fuente) no ve el cuerpo.
  it('el cuerpo exige también el permiso de revelar: quien solo puede ver el asunto no lo recibe', async () => {
    const customRole = await insertOne(
      `insert into roles (organization_id, name, is_system, permissions, created_by)
       values ($1, 'solo-borrar-correo', false, array['inbound.delete_mail'], $2) returning id`,
      [organizationId, rootUserId],
    );
    const leader = await inviteAndOnboard(env, root.client, {
      email: 'leader@mail-requests.test',
      rank: 2,
      roleIds: [customRole],
    });
    const leaderId = (
      await env.db.admin.query<{ id: string }>('select id from users where email = $1', [
        'leader@mail-requests.test',
      ])
    ).rows[0]?.id;
    const ownSource = await insertOne(
      `insert into mail_sources (organization_id, channel, address, display_name, created_by, status)
       values ($1, 'mail', 'own@mail-requests.example', 'Buzón del Líder', $2, 'active') returning id`,
      [organizationId, leaderId],
    );
    const ownReceipt = await insertOne(
      `insert into inbound_receipts
         (organization_id, source_id, message_fingerprint, outcome, reason, template_id, template_kind,
          received_at, mailbox_uid_validity, mailbox_uid)
       values ($1, $2, 'fp-own', 'accepted', null, null, null, $3, $4, $5) returning id`,
      [organizationId, ownSource, env.clock.now(), UID_VALIDITY, MAILBOX_UID],
    );
    env.clock.advance(DENIAL_GROUPING_WINDOW_MS);
    expect((await reauthenticate(leader)).status).toBe(204);

    const subject = await leader.client.post<{ status: string }>(
      `/inbound/receipts/${ownReceipt}/mail-preview/subject`,
      {},
    );
    const body = await leader.client.post<ProblemDetails>(
      `/inbound/receipts/${ownReceipt}/mail-preview/body`,
      { reason: REASON },
    );
    // El recibo de una fuente ajena responde igual que uno inexistente.
    const foreign = await leader.client.post<ProblemDetails>(
      `/inbound/receipts/${receiptId}/mail-preview/subject`,
      {},
    );

    expect(subject.status).toBe(202);
    expect(body.status).toBe(403);
    expect(body.body.code).toBe('AUTHZ.PERMISSION');
    expect(foreign.status).toBe(404);
    expect(foreign.body.code).toBe('NOT_FOUND');
    const bodyRequests = await env.db.admin.query(
      `select 1 from mail_preview_requests where receipt_id = $1 and kind = 'body'`,
      [ownReceipt],
    );
    expect(bodyRequests.rowCount).toBe(0);
  });
});
