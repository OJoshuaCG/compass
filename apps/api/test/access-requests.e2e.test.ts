/**
 * SENSIBLE (ruta protegida: acceso a la bóveda y autorización). Esta prueba la debe revisar una persona.
 * Acceso temporal con aprobación (COD-6) de punta a punta con PostgreSQL real: solicitar, avisar a quienes gestionan,
 * aprobar con vencimiento, rechazar y cancelar; nadie decide su propia solicitud; decidir exige el permiso y MANAGE
 * sobre la cuenta; y todo queda en la auditoría.
 */
import type { Account, AccessRequest, ProblemDetails, Role } from '@iam/contracts';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  STRONG_PASSWORD,
  TestClient,
  enroll,
  inviteAndOnboard,
  startEnvironment,
} from './support/e2e.js';
import type { E2eEnvironment, EnrolledSession } from './support/e2e.js';

const REASON = 'Auditoría trimestral de contenido de la cuenta';
const FOUR_HOURS_MINUTES = 240;
const MILLISECONDS_PER_MINUTE = 60 * 1000;
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

let env: E2eEnvironment;
let orgId: string;
let root: EnrolledSession;
let owner: EnrolledSession;
let admin: EnrolledSession;
let leader: EnrolledSession;
let instagramId: string;

const userId = async (email: string): Promise<string> =>
  (await env.db.admin.query<{ id: string }>('select id from users where email = $1', [email]))
    .rows[0]?.id ?? '';

const newAccount = async (displayName: string): Promise<Account> => {
  const created = await owner.client.post<Account>('/accounts', {
    platformId: instagramId,
    displayName,
  });
  expect(created.status).toBe(201);
  return created.body;
};

/** El dueño comparte la cuenta con MANAGE: así la persona puede decidir solicitudes de esa cuenta. */
const grantManage = async (accountId: string, email: string): Promise<void> => {
  const shared = await owner.client.post(`/accounts/${accountId}/shares`, {
    granteeType: 'user',
    granteeId: await userId(email),
    level: 'MANAGE',
  });
  expect(shared.status).toBe(201);
};

const canSee = async (who: EnrolledSession, accountId: string): Promise<boolean> =>
  (await who.client.get(`/accounts/${accountId}`)).status === 200;

const request = (
  who: EnrolledSession,
  accountId: string,
  overrides: Record<string, unknown> = {},
) =>
  who.client.post<AccessRequest & Pick<ProblemDetails, 'code'>>('/access-requests', {
    accountId,
    level: 'VIEW',
    reason: REASON,
    durationMinutes: FOUR_HOURS_MINUTES,
    ...overrides,
  });

const decide = (who: EnrolledSession, requestId: string, action: 'approve' | 'deny' | 'cancel') =>
  who.client.post<AccessRequest & Pick<ProblemDetails, 'code'>>(
    `/access-requests/${requestId}/${action}`,
  );

const auditRows = async (action: string) =>
  (
    await env.db.admin.query<{
      outcome: string;
      target_id: string | null;
      metadata: Record<string, unknown>;
    }>(
      'select outcome, target_id, metadata from audit_events where organization_id = $1 and action = $2 order by seq',
      [orgId, action],
    )
  ).rows;

const noticesTo = async (email: string) =>
  (
    await env.db.admin.query(
      `select 1 from outbox_events
        where type = 'user.security_notice' and payload->>'kind' = 'access_request'
          and payload->>'userId' = $1`,
      [await userId(email)],
    )
  ).rowCount ?? 0;

const sharesOf = async (accountId: string, email: string) =>
  (
    await env.db.admin.query<{ level: string; expires_at: Date | null; reason: string | null }>(
      `select level, expires_at, reason from shares
        where resource_id = $1 and grantee_id = $2 and revoked_at is null`,
      [accountId, await userId(email)],
    )
  ).rows;

beforeAll(async () => {
  env = await startEnvironment(inject('adminUrl'));
  const created = await env.bootstrapOrganization({
    slug: 'ar',
    rootEmail: 'root@ar.test',
    rootName: 'Ada Lovelace',
  });
  orgId = created.organizationId;
  const rootClient = new TestClient(env, '203.0.113.140');
  await rootClient.post('/auth/login', { email: 'root@ar.test', password: STRONG_PASSWORD });
  root = await enroll(env, rootClient);

  const roles = (await root.client.get<{ data: Role[] }>('/roles')).body.data;
  const roleId = (name: string): string => roles.find((role) => role.name === name)?.id ?? '';
  owner = await inviteAndOnboard(env, root.client, {
    email: 'owner@ar.test',
    rank: 3,
    roleIds: [roleId('Operator')],
  });
  admin = await inviteAndOnboard(env, root.client, {
    email: 'admin@ar.test',
    rank: 1,
    roleIds: [roleId('Administrator')],
  });
  leader = await inviteAndOnboard(env, root.client, {
    email: 'leader@ar.test',
    rank: 2,
    roleIds: [roleId('Leader')],
  });
  const platforms = await owner.client.get<{ data: { id: string; slug: string }[] }>('/platforms');
  instagramId = platforms.body.data.find((platform) => platform.slug === 'instagram')?.id ?? '';
});

afterAll(async () => {
  await env.close();
});

describe('access requests (COD-6)', () => {
  it('creates a pending request, notifies who manages the account (not the requester) and audits it', async () => {
    const account = await newAccount('Pinterest de marca');
    const before = await noticesTo('owner@ar.test');
    const requesterBefore = await noticesTo('admin@ar.test');

    const created = await request(admin, account.id);

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      status: 'pending',
      level: 'VIEW',
      durationMinutes: FOUR_HOURS_MINUTES,
      accountName: 'Pinterest de marca',
      expiresAt: null,
    });
    expect(await noticesTo('owner@ar.test')).toBe(before + 1);
    expect(await noticesTo('admin@ar.test')).toBe(requesterBefore);
    const queued = await env.db.admin.query<{ payload: Record<string, unknown> }>(
      `select payload from outbox_events
        where type = 'user.security_notice' and payload->>'kind' = 'access_request'`,
    );
    for (const row of queued.rows) {
      // El aviso viaja solo con ids, tipo y fecha: nunca el nombre de la cuenta ni el motivo.
      expect(Object.keys(row.payload).sort()).toEqual(['kind', 'occurredAt', 'userId']);
    }
    const events = (await auditRows('access_request.created')).filter(
      (event) => event.target_id === account.id,
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.metadata).toMatchObject({ level: 'VIEW', reason: REASON, notified: 1 });
    expect(
      (await admin.client.get<{ data: AccessRequest[] }>('/access-requests/mine')).body.data[0],
    ).toMatchObject({ id: created.body.id, status: 'pending' });
  });

  it('refuses a second pending request, a level the person already has and a missing account', async () => {
    const account = await newAccount('Duplicadas');
    expect((await request(admin, account.id)).status).toBe(201);

    const duplicate = await request(admin, account.id);
    const hasAccess = await request(owner, account.id);
    const missing = await request(admin, '0198ffff-0000-7000-8000-000000000999');

    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('ACCESS_REQUEST.ALREADY_PENDING');
    expect(hasAccess.status).toBe(409);
    expect(hasAccess.body.code).toBe('ACCESS_REQUEST.ALREADY_HAS_ACCESS');
    expect(missing.status).toBe(404);
  });

  it('rejects an invalid duration or a short reason at the boundary', async () => {
    const account = await newAccount('Validación');
    expect((await request(admin, account.id, { durationMinutes: 9 * 60 })).status).toBe(422);
    expect((await request(admin, account.id, { durationMinutes: 5 })).status).toBe(422);
    expect((await request(admin, account.id, { reason: 'corto' })).status).toBe(422);
  });

  it('approving creates a share that expires after the requested duration and shows the account', async () => {
    const account = await newAccount('Aprobada');
    await grantManage(account.id, 'leader@ar.test');
    const created = await request(admin, account.id);
    expect(await canSee(admin, account.id)).toBe(false);
    const pending = await leader.client.get<{ data: AccessRequest[] }>('/access-requests/pending');
    expect(pending.body.data.map((item) => item.id)).toContain(created.body.id);

    const approved = await decide(leader, created.body.id, 'approve');

    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('approved');
    const expectedExpiry = Date.now() + FOUR_HOURS_MINUTES * MILLISECONDS_PER_MINUTE;
    expect(
      Math.abs(new Date(approved.body.expiresAt ?? 0).getTime() - expectedExpiry),
    ).toBeLessThan(CLOCK_TOLERANCE_MS);
    expect(await canSee(admin, account.id)).toBe(true);
    const [share] = await sharesOf(account.id, 'admin@ar.test');
    expect(share).toMatchObject({ level: 'VIEW', reason: REASON });
    expect(share?.expires_at).not.toBeNull();
    expect(
      (await auditRows('access_request.approved')).filter(
        (event) => event.target_id === account.id,
      ),
    ).toHaveLength(1);
    const again = await decide(leader, created.body.id, 'approve');
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ACCESS_REQUEST.NOT_PENDING');
  });

  // SENSIBLE (revisión humana): lo vencido deja de dar acceso aunque nadie lo retire (la vista effective_access lo ignora).
  it('stops giving access once the share expires, without anyone revoking it', async () => {
    const account = await newAccount('Vence sola');
    await grantManage(account.id, 'leader@ar.test');
    const created = await request(admin, account.id, { durationMinutes: 15 });
    expect((await decide(leader, created.body.id, 'approve')).status).toBe(200);
    expect(await canSee(admin, account.id)).toBe(true);

    await env.db.admin.query(
      `update shares set expires_at = now() - interval '1 minute'
        where resource_id = $1 and grantee_id = $2`,
      [account.id, await userId('admin@ar.test')],
    );

    expect(await canSee(admin, account.id)).toBe(false);
    const mine = await admin.client.get<{ data: AccessRequest[] }>('/access-requests/mine');
    expect(mine.body.data.find((item) => item.id === created.body.id)?.status).toBe('expired');
  });

  it('refuses a request for a higher level while a live direct share exists', async () => {
    const account = await newAccount('Acceso directo');
    const shared = await owner.client.post(`/accounts/${account.id}/shares`, {
      granteeType: 'user',
      granteeId: await userId('admin@ar.test'),
      level: 'USE',
    });
    expect(shared.status).toBe(201);

    const created = await request(admin, account.id, { level: 'EDIT' });

    expect(created.status).toBe(409);
    expect(created.body.code).toBe('SHARE.ALREADY_EXISTS');
  });

  // SENSIBLE (revisión humana): nadie decide su propia solicitud aunque tenga el permiso y MANAGE.
  it('does not let anyone decide their own request, even with the permission and MANAGE', async () => {
    const account = await newAccount('Autoaprobación');
    const created = await request(leader, account.id);
    expect(created.status).toBe(201);
    await grantManage(account.id, 'leader@ar.test');

    const approve = await decide(leader, created.body.id, 'approve');
    const deny = await decide(leader, created.body.id, 'deny');

    expect(approve.status).toBe(403);
    expect(approve.body.code).toBe('ACCESS_REQUEST.SELF_DECISION');
    expect(deny.status).toBe(403);
    expect(await sharesOf(account.id, 'leader@ar.test')).toEqual([
      expect.objectContaining({ level: 'MANAGE' }),
    ]);
    const pending = await leader.client.get<{ data: AccessRequest[] }>('/access-requests/pending');
    expect(pending.body.data.map((item) => item.id)).not.toContain(created.body.id);
    // Quien no gestiona la cuenta no la ve: responde igual que una solicitud inexistente.
    expect((await decide(admin, created.body.id, 'approve')).status).toBe(404);
    // Aprobar y rechazar la propia solicitud son negaciones idénticas: la auditoría las agrupa en un evento (ADR 0022).
    const denials = await env.db.admin.query(
      `select 1 from audit_events
        where organization_id = $1 and action = 'authz.denied' and target_id = $2
          and reason_code = 'ACCESS_REQUEST.SELF_DECISION'`,
      [orgId, account.id],
    );
    expect(denials.rowCount).toBe(1);
  });

  // SENSIBLE (revisión humana): el permiso solo no basta, y MANAGE sin el permiso tampoco.
  it('requires both the permission and MANAGE on the account', async () => {
    const account = await newAccount('Dos llaves');
    const created = await request(admin, account.id);

    const withoutManage = await decide(leader, created.body.id, 'approve');
    const withoutPermission = await decide(owner, created.body.id, 'approve');
    const pendingWithoutPermission = await owner.client.get<ProblemDetails>(
      '/access-requests/pending',
    );

    expect(withoutManage.status).toBe(404);
    expect(withoutPermission.status).toBe(403);
    expect(pendingWithoutPermission.status).toBe(403);
    expect(await canSee(admin, account.id)).toBe(false);
    // Sin el permiso, la negación queda en la auditoría.
    const permissionDenials = await env.db.admin.query(
      `select 1 from audit_events
        where organization_id = $1 and action = 'authz.denied' and reason_code = 'AUTHZ.PERMISSION'
          and metadata->>'permission' = 'access_request.approve'`,
      [orgId],
    );
    expect(permissionDenials.rowCount).toBeGreaterThanOrEqual(1);
    const stillPending = await admin.client.get<{ data: AccessRequest[] }>('/access-requests/mine');
    expect(stillPending.body.data.find((item) => item.id === created.body.id)?.status).toBe(
      'pending',
    );
  });

  it('denying keeps the access closed and a person can cancel their own pending request', async () => {
    const account = await newAccount('Rechazada y cancelada');
    await grantManage(account.id, 'leader@ar.test');
    const toDeny = await request(admin, account.id);

    const denied = await decide(leader, toDeny.body.id, 'deny');
    expect(denied.status).toBe(200);
    expect(denied.body.status).toBe('denied');
    expect(await canSee(admin, account.id)).toBe(false);

    const toCancel = await request(admin, account.id);
    const strangerCancel = await decide(leader, toCancel.body.id, 'cancel');
    const cancelled = await decide(admin, toCancel.body.id, 'cancel');

    expect(strangerCancel.status).toBe(404);
    expect(cancelled.body.status).toBe('cancelled');
    expect((await auditRows('access_request.denied')).length).toBeGreaterThanOrEqual(1);
    expect((await auditRows('access_request.cancelled')).length).toBeGreaterThanOrEqual(1);
  });
});
