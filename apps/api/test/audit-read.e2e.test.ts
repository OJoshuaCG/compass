/**
 * SENSIBLE (ruta protegida: auditoría y autorización). Esta prueba la debe revisar una persona.
 *
 * Recorre la lectura de la bitácora por HTTP con la pila real: quién puede leerla, hasta dónde,
 * que la negación queda auditada y que ninguna petición puede ampliar el alcance de su sesión.
 */
import { auditChainSummarySchema, auditEventSchema, pageSchema } from '@iam/contracts';
import type { AuditEventView, ProblemDetails, Role } from '@iam/contracts';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  STRONG_PASSWORD,
  TestClient,
  enroll,
  inviteAndOnboard,
  startEnvironment,
} from './support/e2e.js';
import type { E2eEnvironment, EnrolledSession } from './support/e2e.js';

const eventsPageSchema = pageSchema(auditEventSchema);

let env: E2eEnvironment;
let organizationId: string;
let admin: EnrolledSession;
let leader: EnrolledSession;
let teamOperator: EnrolledSession;
let leaderId: string;
let teamOperatorId: string;
let strangerOperatorId: string;

const idOf = async (email: string): Promise<string> =>
  (await env.db.admin.query<{ id: string }>('select id from users where email = $1', [email]))
    .rows[0]?.id ?? '';

async function readEvents(client: TestClient, query = 'limit=100'): Promise<AuditEventView[]> {
  const response = await client.get(`/audit/events?${query}`);
  expect(response.status).toBe(200);
  return eventsPageSchema.parse(response.body).data;
}

beforeAll(async () => {
  env = await startEnvironment(inject('adminUrl'));
  const created = await env.bootstrapOrganization({
    slug: 'auditread',
    rootEmail: 'root@auditread.test',
    rootName: 'Ada Lovelace',
  });
  organizationId = created.organizationId;

  const rootClient = new TestClient(env, '203.0.113.130');
  await rootClient.post('/auth/login', { email: 'root@auditread.test', password: STRONG_PASSWORD });
  const root = await enroll(env, rootClient);

  const roles = (await root.client.get<{ data: Role[] }>('/roles')).body.data;
  const roleId = (name: string): string => roles.find((role) => role.name === name)?.id ?? '';

  admin = await inviteAndOnboard(env, root.client, {
    email: 'admin@auditread.test',
    rank: 1,
    roleIds: [roleId('Administrator')],
  });
  leader = await inviteAndOnboard(env, root.client, {
    email: 'leader@auditread.test',
    rank: 2,
    roleIds: [roleId('Leader')],
  });
  leaderId = await idOf('leader@auditread.test');
  teamOperator = await inviteAndOnboard(env, leader.client, {
    email: 'team@auditread.test',
    rank: 3,
    roleIds: [roleId('Operator')],
    managerId: leaderId,
  });
  await inviteAndOnboard(env, root.client, {
    email: 'stranger@auditread.test',
    rank: 3,
    roleIds: [roleId('Operator')],
  });
  teamOperatorId = await idOf('team@auditread.test');
  strangerOperatorId = await idOf('stranger@auditread.test');
});

afterAll(async () => {
  await env.close();
});

describe('GET /audit/events', () => {
  it('requires a session', async () => {
    const anonymous = new TestClient(env, '203.0.113.131');

    expect((await anonymous.get('/audit/events')).status).toBe(401);
    expect((await anonymous.get('/audit/chain')).status).toBe(401);
  });

  it('gives a reader of the whole audit every event of the organization, in the contract shape', async () => {
    const events = await readEvents(admin.client);

    const actorIds = new Set(events.map((event) => event.actor?.id));
    expect(actorIds).toContain(leaderId);
    expect(actorIds).toContain(teamOperatorId);
    expect(actorIds).toContain(strangerOperatorId);
    const sequences = events.map((event) => BigInt(event.seq));
    expect(sequences).toEqual([...sequences].sort((a, b) => (a > b ? -1 : 1)));
    const stored = await env.db.admin.query<{ n: string }>(
      'select count(*) as n from audit_events where organization_id = $1 and id = any($2::uuid[])',
      [organizationId, events.map((event) => event.id)],
    );
    expect(Number(stored.rows[0]?.n)).toBe(events.length);
  });

  it('limits a leader to themselves, their team and what was done to them', async () => {
    const events = await readEvents(leader.client);

    expect(events.length).toBeGreaterThan(0);
    const inScope = new Set([leaderId, teamOperatorId]);
    for (const event of events) {
      const byScope = event.actor !== null && inScope.has(event.actor.id);
      const onScope =
        event.targetType === 'user' && event.targetId !== null && inScope.has(event.targetId);
      expect(byScope || onScope).toBe(true);
    }
    expect(events.some((event) => event.actor?.id === strangerOperatorId)).toBe(false);
    // Los eventos sin persona (inicios de sesión fallidos, sistema) no son del ámbito de nadie.
    expect(events.some((event) => event.actor === null)).toBe(false);
  });

  it('does not let a request widen the scope of a leader', async () => {
    const baseline = await readEvents(leader.client);
    const attempts = [
      `limit=100&actorId=${strangerOperatorId}`,
      `limit=100&scope=organization`,
      `limit=100&q=${encodeURIComponent('stranger')}`,
    ];

    for (const attempt of attempts) {
      const events = await readEvents(leader.client, attempt);
      expect(events.some((event) => event.actor?.id === strangerOperatorId)).toBe(false);
      expect(events.length).toBeLessThanOrEqual(baseline.length);
    }
  });

  it('denies a person without the permission and audits the denial', async () => {
    const response = await teamOperator.client.get<ProblemDetails>('/audit/events?limit=10');

    expect(response.status).toBe(403);
    const denial = await env.db.admin.query<{ metadata: Record<string, unknown> }>(
      `select metadata from audit_events
        where organization_id = $1 and action = 'authz.denied' and actor_id = $2
        order by seq desc limit 1`,
      [organizationId, teamOperatorId],
    );
    expect(denial.rows[0]?.metadata).toMatchObject({ permission: 'audit.read_scope' });
  });

  it('filters by category and period and rejects values it does not know', async () => {
    const logins = await readEvents(admin.client, 'limit=100&type=session&range=24h');

    expect(logins.length).toBeGreaterThan(0);
    expect(logins.every((event) => event.action.startsWith('auth.'))).toBe(true);
    for (const invalid of ['type=everything', 'range=1y', 'limit=7']) {
      expect((await admin.client.get(`/audit/events?${invalid}`)).status).toBe(422);
    }
  });

  it('pages with an opaque cursor and falls back to the first page on a manipulated one', async () => {
    const first = eventsPageSchema.parse((await admin.client.get('/audit/events?limit=10')).body);
    expect(first.page.nextCursor).not.toBeNull();
    const second = eventsPageSchema.parse(
      (await admin.client.get(`/audit/events?limit=10&cursor=${first.page.nextCursor ?? ''}`)).body,
    );
    const manipulated = eventsPageSchema.parse(
      (await admin.client.get("/audit/events?limit=10&cursor=1'%3B%20drop%20table")).body,
    );

    const firstIds = new Set(first.data.map((event) => event.id));
    expect(second.data.every((event) => !firstIds.has(event.id))).toBe(true);
    expect(manipulated.data.map((event) => event.id)).toEqual(first.data.map((event) => event.id));
  });
});

describe('GET /audit/chain', () => {
  it('gives the head of the chain to a reader of the whole audit', async () => {
    const response = await admin.client.get('/audit/chain');

    expect(response.status).toBe(200);
    const summary = auditChainSummarySchema.parse(response.body);
    const head = await env.db.admin.query<{ seq: string; hash: string }>(
      `select seq::text as seq, encode(hash, 'hex') as hash from audit_events
        where organization_id = $1 order by seq desc limit 1`,
      [organizationId],
    );
    // Entre la lectura y la consulta pudo escribirse otro evento (por ejemplo, un inicio de sesión): la cabeza
    // leída nunca va por delante de la de la base.
    expect(BigInt(summary.totalEvents)).toBeLessThanOrEqual(BigInt(head.rows[0]?.seq ?? '0'));
    expect(summary.lastHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('denies it to a reader of only their scope', async () => {
    expect((await leader.client.get('/audit/chain')).status).toBe(403);
  });
});
