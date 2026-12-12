/**
 * SENSIBLE (ruta protegida: identidad y acceso). Esta prueba la debe revisar una persona.
 * Restablecer los factores de una persona que lo perdió todo (COD-15, AU-13), contra PostgreSQL real: solo su
 * responsable o la Raíz, con reautenticación y motivo escrito; nunca la Raíz, nunca fuera del subárbol, nunca a
 * alguien suspendido; la persona conserva su contraseña, vuelve a registrar un factor y sus sesiones viejas mueren.
 */
import type { ProblemDetails } from '@iam/contracts';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  STRONG_PASSWORD,
  TestClient,
  enroll,
  freshTotp,
  inviteAndOnboard,
  startEnvironment,
} from './support/e2e.js';
import type { E2eEnvironment, EnrolledSession } from './support/e2e.js';

const REASON = 'Perdió su teléfono; verificada por videollamada';

let env: E2eEnvironment;
let orgId: string;
let root: EnrolledSession;
let adminA: EnrolledSession;
let adminB: EnrolledSession;
let leader1: EnrolledSession;
let leader3: EnrolledSession;
let operatorOf: Record<string, EnrolledSession>;

const idOf = async (email: string): Promise<string> =>
  (await env.db.admin.query<{ id: string }>('select id from users where email = $1', [email]))
    .rows[0]?.id ?? '';

const statusOf = async (email: string): Promise<string | undefined> =>
  (
    await env.db.admin.query<{ status: string }>('select status from users where email = $1', [
      email,
    ])
  ).rows[0]?.status;

const liveFactors = async (userId: string): Promise<number> =>
  (
    await env.db.admin.query(
      `select 1 from user_totp_factors where user_id = $1 and revoked_at is null
       union all select 1 from webauthn_credentials where user_id = $1 and revoked_at is null
       union all select 1 from user_recovery_codes where user_id = $1 and used_at is null and kind = 'recovery'`,
      [userId],
    )
  ).rowCount ?? 0;

const audit = async (action: string) =>
  (
    await env.db.admin.query<{ outcome: string; metadata: Record<string, unknown> }>(
      'select outcome, metadata from audit_events where organization_id = $1 and action = $2 order by seq',
      [orgId, action],
    )
  ).rows;

const reauth = (who: EnrolledSession) =>
  who.client.post('/auth/reauth', { code: freshTotp(who.secret, env.clock) });

const resetFactors = (who: EnrolledSession, targetId: string, reason: unknown = REASON) =>
  who.client.post<ProblemDetails>(`/users/${targetId}/factors/reset`, { reason });

beforeAll(async () => {
  env = await startEnvironment(inject('adminUrl'));
  const created = await env.bootstrapOrganization({
    slug: 'rf',
    rootEmail: 'root@rf.test',
    rootName: 'Ada Lovelace',
  });
  orgId = created.organizationId;
  const rootClient = new TestClient(env, '203.0.113.150');
  await rootClient.post('/auth/login', { email: 'root@rf.test', password: STRONG_PASSWORD });
  root = await enroll(env, rootClient);

  adminA = await inviteAndOnboard(env, root.client, { email: 'a@rf.test', rank: 1 });
  adminB = await inviteAndOnboard(env, root.client, { email: 'b@rf.test', rank: 1 });
  leader1 = await inviteAndOnboard(env, adminA.client, { email: 'l1@rf.test', rank: 2 });
  leader3 = await inviteAndOnboard(env, adminA.client, { email: 'l3@rf.test', rank: 2 });
  operatorOf = {};
  for (const name of ['happy', 'root', 'noreauth', 'suspended', 'outside', 'short', 'passkey']) {
    operatorOf[name] = await inviteAndOnboard(env, leader1.client, {
      email: `o-${name}@rf.test`,
      rank: 3,
    });
  }
});

afterAll(async () => {
  await env.close();
});

describe('resetting the factors of a person who lost everything (COD-15)', () => {
  it('the manager resets them: factors and sessions die, the password stays and they enroll again', async () => {
    const operator = operatorOf['happy'] as EnrolledSession;
    const operatorId = await idOf('o-happy@rf.test');
    expect(await liveFactors(operatorId)).toBeGreaterThan(0);
    expect((await operator.client.get('/me')).status).toBe(200);

    expect((await reauth(leader1)).status).toBe(204);
    const response = await resetFactors(leader1, operatorId);

    expect(response.status).toBe(204);
    expect(await liveFactors(operatorId)).toBe(0);
    expect(await statusOf('o-happy@rf.test')).toBe('invited');
    // La sesión que tenía abierta murió.
    expect((await operator.client.get('/me')).status).toBe(401);

    // Entra con su contraseña de siempre y vuelve a registrar un factor nuevo.
    const again = new TestClient(env, '203.0.113.151');
    expect(
      (await again.post('/auth/login', { email: 'o-happy@rf.test', password: STRONG_PASSWORD }))
        .status,
    ).toBe(200);
    const reenrolled = await enroll(env, again);
    expect((await again.get('/me')).status).toBe(200);
    expect(reenrolled.secret).not.toBe(operator.secret);
    expect(await statusOf('o-happy@rf.test')).toBe('active');
  });

  // SENSIBLE (revisión humana): las llaves de acceso también son segundo factor; un restablecimiento no puede dejarlas vivas.
  it('also revokes the passkeys, not only the authenticator app', async () => {
    const operatorId = await idOf('o-passkey@rf.test');
    await env.db.admin.query(
      `insert into webauthn_credentials (organization_id, user_id, credential_id, public_key, name)
       values ($1, $2, $3, $4, 'Test key')`,
      [orgId, operatorId, Buffer.from('rf-passkey'), Buffer.from('public-key')],
    );
    const passkeys = () =>
      env.db.admin.query(
        'select 1 from webauthn_credentials where user_id = $1 and revoked_at is null',
        [operatorId],
      );
    expect((await passkeys()).rowCount).toBe(1);
    expect((await reauth(leader1)).status).toBe(204);

    expect((await resetFactors(leader1, operatorId)).status).toBe(204);

    expect((await passkeys()).rowCount).toBe(0);
  });

  it('is audited with the written reason and queues one notice to the person, with no secrets', async () => {
    const operatorId = await idOf('o-happy@rf.test');

    const events = await audit('user.factors_reset');
    expect(events.filter((event) => event.metadata['reason'] === REASON)).toHaveLength(2);
    expect(events.every((event) => event.outcome === 'success')).toBe(true);
    const queued = await env.db.admin.query<{ payload: Record<string, unknown> }>(
      `select payload from outbox_events
        where type = 'user.security_notice' and payload->>'userId' = $1 and payload->>'kind' = 'factors_reset'`,
      [operatorId],
    );
    expect(queued.rows).toHaveLength(1);
    expect(Object.keys(queued.rows[0]?.payload ?? {}).sort()).toEqual([
      'kind',
      'occurredAt',
      'userId',
    ]);
  });

  it('the Root can reset anybody below them', async () => {
    const operatorId = await idOf('o-root@rf.test');
    expect((await reauth(root)).status).toBe(204);

    expect((await resetFactors(root, operatorId)).status).toBe(204);

    expect(await liveFactors(operatorId)).toBe(0);
  });

  // SENSIBLE (revisión humana): sin reautenticación reciente no se restablece nada.
  it('requires a recent reauthentication', async () => {
    const operatorId = await idOf('o-noreauth@rf.test');
    const before = await liveFactors(operatorId);

    const response = await resetFactors(adminA, operatorId);

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('AUTHZ.REAUTH_REQUIRED');
    expect(await liveFactors(operatorId)).toBe(before);
    expect(await statusOf('o-noreauth@rf.test')).toBe('active');
  });

  // SENSIBLE (revisión humana): quien no tiene a la persona en su subárbol no puede, y la negación se audita.
  it('a manager outside the branch cannot, and the denial is audited', async () => {
    const operatorId = await idOf('o-outside@rf.test');
    const before = (await audit('authz.denied')).length;
    expect((await reauth(leader3)).status).toBe(204);

    const response = await resetFactors(leader3, operatorId);

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('AUTHZ.HIERARCHY.NOT_IN_SUBTREE');
    expect(await liveFactors(operatorId)).toBeGreaterThan(0);
    expect((await audit('authz.denied')).length).toBe(before + 1);
  });

  // SENSIBLE (revisión humana): un Operador no puede ni con reautenticación. Aquí lo frena a la vez la falta del permiso
  // (`access-domain.test.ts` lo fija en las plantillas) y que no tiene a nadie por debajo; la prueba solo comprueba
  // el resultado, no cuál de las dos barreras actuó.
  it('an Operator cannot, even re-authenticated', async () => {
    const operator = operatorOf['outside'] as EnrolledSession;
    const targetId = await idOf('o-short@rf.test');
    expect((await reauth(operator)).status).toBe(204);

    const response = await resetFactors(operator, targetId);

    expect(response.status).toBe(403);
    expect(await liveFactors(targetId)).toBeGreaterThan(0);
  });

  // SENSIBLE (revisión humana): la Raíz solo se restablece con los códigos de emergencia de los custodios. Un
  // Administrador y la propia Raíz chocan con la jerarquía (la Raíz nunca está por debajo de nadie ni de sí misma).
  it('nobody can reset the Root, not even themselves, and each denial is audited', async () => {
    const rootId = await idOf('root@rf.test');
    const successesBefore = (await audit('user.factors_reset')).length;
    const deniedBefore = (await audit('authz.denied')).length;
    const before = await liveFactors(rootId);
    expect((await reauth(adminA)).status).toBe(204);
    expect((await reauth(root)).status).toBe(204);

    const byAdmin = await resetFactors(adminA, rootId);
    const byRoot = await resetFactors(root, rootId);

    expect(byAdmin.status).toBe(403);
    expect(byAdmin.body.code).toBe('AUTHZ.HIERARCHY.NOT_IN_SUBTREE');
    expect(byRoot.status).toBe(403);
    expect(byRoot.body.code).toBe('AUTHZ.HIERARCHY.NOT_IN_SUBTREE');
    expect(await liveFactors(rootId)).toBe(before);
    expect((await audit('user.factors_reset')).length).toBe(successesBefore);
    expect((await audit('authz.denied')).length).toBe(deniedBefore + 2);
  });

  // SENSIBLE (revisión humana): suspender es una decisión deliberada que restablecer no deshace.
  it('rejects a suspended person and changes nothing', async () => {
    const operatorId = await idOf('o-suspended@rf.test');
    expect((await adminA.client.post(`/users/${operatorId}/suspend`)).status).toBe(204);
    const before = await liveFactors(operatorId);
    const deniedBefore = (await audit('authz.denied')).length;
    expect((await reauth(adminA)).status).toBe(204);

    const response = await resetFactors(adminA, operatorId);

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('USER.INVALID_STATE');
    expect((await audit('authz.denied')).length).toBe(deniedBefore + 1);
    expect(await liveFactors(operatorId)).toBe(before);
    expect(await statusOf('o-suspended@rf.test')).toBe('suspended');
  });

  it('demands a written reason of at least 10 characters', async () => {
    const operatorId = await idOf('o-short@rf.test');
    expect((await reauth(adminA)).status).toBe(204);

    for (const reason of ['', 'x', '         ', 'corto']) {
      expect((await resetFactors(adminA, operatorId, reason)).status).toBe(422);
    }
    // `null` y no `undefined`: un argumento `undefined` se sustituye por el motivo por defecto.
    expect((await resetFactors(adminA, operatorId, null)).status).toBe(422);
    expect(await liveFactors(operatorId)).toBeGreaterThan(0);
  });

  it('a peer Administrator outside the branch cannot either', async () => {
    const operatorId = await idOf('o-short@rf.test');
    expect((await reauth(adminB)).status).toBe(204);

    const response = await resetFactors(adminB, operatorId);

    expect(response.status).toBe(403);
    expect(await liveFactors(operatorId)).toBeGreaterThan(0);
  });
});
