/**
 * SENSIBLE (ruta protegida: auditoría y aislamiento). Esta prueba la debe revisar una persona.
 *
 * Protege la lectura de la bitácora contra PostgreSQL real: aislamiento entre organizaciones, el
 * alcance del subárbol, que los nombres de cuentas solo se resuelvan para quien lee toda la
 * auditoría y que la búsqueda y la paginación no se puedan manipular.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  PgAuditEventReader,
  PgAuditEventRepository,
  RecordAuditEvent,
} from '../src/modules/audit/index.js';
import type {
  AuditEventInput,
  AuditEventReadQuery,
  AuditEventRow,
} from '../src/modules/audit/index.js';
import { PgUnitOfWork } from '../src/modules/organization/index.js';
import { AsyncLocalRequestContext } from '../src/shared/infrastructure/async-local-request-context.js';
import { UuidV7Generator } from '../src/shared/infrastructure/uuid-v7-generator.js';
import { asUserId } from '../src/shared/kernel/index.js';
import { contextFor } from './support/context.js';
import { createTestDatabase } from './support/database.js';
import type { TestDatabase } from './support/database.js';

let db: TestDatabase;
const requestContext = new AsyncLocalRequestContext();
let uow: PgUnitOfWork;
let audit: RecordAuditEvent;
let reader: PgAuditEventReader;

interface Organization {
  id: string;
  root: string;
  leader: string;
  report: string;
  peer: string;
  accountId: string;
  credentialId: string;
}

let orgA: Organization;
let orgB: Organization;

const LONG_AGO = new Date('2000-01-01T00:00:00.000Z');
const PAGE_SIZE_ALL = 100;

const insertId = async (sql: string, params: unknown[]): Promise<string> => {
  const result = await db.admin.query<{ id: string }>(sql, params);
  const id = result.rows[0]?.id;
  if (id === undefined) throw new Error('seed failed');
  return id;
};

const insertUser = (
  organization: string,
  slug: string,
  name: string,
  rank: number,
  managedBy: string | null,
): Promise<string> =>
  insertId(
    `insert into users (organization_id, email, display_name, rank, managed_by)
     values ($1, $2, $3, $4, $5) returning id`,
    [organization, `${slug}@example.test`, name, rank, managedBy],
  );

async function seedOrganization(slug: string): Promise<Organization> {
  const id = await db.seedOrganization(slug);
  const root = await insertUser(id, `root-${slug}`, `Raíz ${slug}`, 0, null);
  const leader = await insertUser(id, `leader-${slug}`, `Líder ${slug}`, 2, root);
  const report = await insertUser(id, `report-${slug}`, `Operadora ${slug}`, 3, leader);
  const peer = await insertUser(id, `peer-${slug}`, `Par ${slug}`, 2, root);
  const accountId = await insertId(
    `insert into accounts (organization_id, platform_id, display_name, created_by)
     values ($1, (select id from platforms where organization_id is null limit 1), $2, $3)
     returning id`,
    [id, `Cuenta ${slug}`, root],
  );
  const credentialId = await insertId(
    `insert into credentials (organization_id, account_id, label, kind, created_by)
     values ($1, $2, 'Acceso principal', 'password', $3) returning id`,
    [id, accountId, root],
  );
  await grantManage(id, accountId, leader, root);
  return { id, root, leader, report, peer, accountId, credentialId };
}

/** Comparte la cuenta con nivel MANAGE: es lo que hace «gestor» a una persona (governance.md §2). */
const grantManage = (
  organization: string,
  accountId: string,
  granteeId: string,
  grantedBy: string,
): Promise<string> =>
  insertId(
    `insert into shares (organization_id, resource_type, resource_id, grantee_type, grantee_id, level, granted_by)
     values ($1, 'account', $2, 'user', $3, 'MANAGE', $4) returning id`,
    [organization, accountId, granteeId, grantedBy],
  );

beforeAll(async () => {
  db = await createTestDatabase(inject('adminUrl'));
  uow = new PgUnitOfWork(db.appPool, requestContext, db.independentPool);
  const repository = new PgAuditEventRepository(uow);
  audit = new RecordAuditEvent({ repository, context: requestContext, ids: new UuidV7Generator() });
  reader = new PgAuditEventReader(uow);
  orgA = await seedOrganization('read-a');
  orgB = await seedOrganization('read-b');
});

afterAll(async () => {
  await db.close();
});

const inOrg = <T>(organization: Organization, fn: () => Promise<T>): Promise<T> =>
  requestContext.run(contextFor(organization.id), () => uow.run(fn));

async function record(organization: Organization, overrides: Partial<AuditEventInput>) {
  await inOrg(organization, async () => {
    const result = await audit.record({
      action: 'credential.revealed',
      actorId: null,
      targetType: null,
      targetId: null,
      outcome: 'success',
      reasonCode: null,
      ip: '203.0.113.7',
      requestId: 'req-read',
      metadata: {},
      ...overrides,
    });
    if (!result.ok) throw new Error(`record failed: ${result.error.code}`);
  });
}

const query = (overrides: Partial<AuditEventReadQuery> = {}): AuditEventReadQuery => ({
  scope: { kind: 'organization' },
  category: null,
  since: LONG_AGO,
  search: null,
  limit: PAGE_SIZE_ALL,
  beforeSeq: null,
  resolveVaultNames: false,
  ...overrides,
});

const read = (organization: Organization, overrides: Partial<AuditEventReadQuery> = {}) =>
  inOrg(organization, () => reader.list(query(overrides)));

const actions = (rows: readonly AuditEventRow[]): string[] => rows.map((row) => row.action);

describe('PgAuditEventReader', () => {
  beforeAll(async () => {
    // Orden de escritura (el más antiguo primero), para comprobar el orden de lectura.
    await record(orgA, {
      action: 'auth.login_failed',
      outcome: 'denied',
      reasonCode: 'BAD_PASSWORD',
    });
    await record(orgA, {
      action: 'user.invited',
      actorId: asUserId(orgA.root),
      targetType: 'user',
      targetId: orgA.report,
    });
    await record(orgA, {
      action: 'credential.revealed',
      actorId: asUserId(orgA.report),
      targetType: 'credential',
      targetId: orgA.credentialId,
    });
    await record(orgA, {
      action: 'share.granted',
      actorId: asUserId(orgA.peer),
      targetType: 'account',
      targetId: orgA.accountId,
    });
    await record(orgA, {
      action: 'credential.totp_code_issued',
      actorId: asUserId(orgA.leader),
      targetType: 'credential',
      targetId: orgA.credentialId,
    });
    await record(orgA, {
      action: 'authz.denied',
      outcome: 'denied',
      reasonCode: 'AUTHZ.PERMISSION',
      actorId: asUserId(orgA.report),
    });
    await record(orgB, {
      action: 'credential.revealed',
      actorId: asUserId(orgB.root),
      targetType: 'credential',
      targetId: orgB.credentialId,
    });
  });

  it('reads the whole organization, newest first, with the actor names', async () => {
    const page = await read(orgA);

    expect(actions(page.rows)).toEqual([
      'authz.denied',
      'credential.totp_code_issued',
      'share.granted',
      'credential.revealed',
      'user.invited',
      'auth.login_failed',
    ]);
    expect(page.rows.map((row) => row.actorName)).toEqual([
      'Operadora read-a',
      'Líder read-a',
      'Par read-a',
      'Operadora read-a',
      'Raíz read-a',
      null,
    ]);
    expect(page.nextBeforeSeq).toBeNull();
  });

  it('never returns events of another organization, whatever the scope', async () => {
    const wide = await read(orgA);
    const narrow = await read(orgA, { scope: { kind: 'subtree', readerId: orgB.root } });

    expect(wide.rows.every((row) => row.organizationId === orgA.id)).toBe(true);
    expect(narrow.rows).toEqual([]);
    expect(await read(orgB)).toMatchObject({ rows: [{ actorName: 'Raíz read-b' }] });
  });

  it('limits a leader to themselves, their reports, what was done to them and what they manage', async () => {
    const page = await read(orgA, { scope: { kind: 'subtree', readerId: orgA.leader } });

    // Propios (totp), de la subordinada (revealed, denied), lo hecho sobre ella (invited) y lo hecho sobre la
    // cuenta que gestiona (el share.granted del par). Fuera: el sin persona.
    expect(actions(page.rows)).toEqual([
      'authz.denied',
      'credential.totp_code_issued',
      'share.granted',
      'credential.revealed',
      'user.invited',
    ]);
  });

  it('limits a person with no reports and no managed resources to themselves and what was done to them', async () => {
    const page = await read(orgA, { scope: { kind: 'subtree', readerId: orgA.report } });

    expect(actions(page.rows)).toEqual(['authz.denied', 'credential.revealed', 'user.invited']);
  });

  it('does not include events without a person in a scoped read', async () => {
    const page = await read(orgA, { scope: { kind: 'subtree', readerId: orgA.root } });

    // La Raíz está en la raíz del subárbol: ve a todos los demás, pero no el evento sin persona.
    expect(page.rows.some((row) => row.actorId === null)).toBe(false);
  });

  it('resolves account and credential names only when asked to', async () => {
    const withoutNames = await read(orgA, { category: 'share' });
    const withNames = await read(orgA, { category: 'share', resolveVaultNames: true });
    const credentials = await read(orgA, { category: 'reveal', resolveVaultNames: true });

    expect(withoutNames.rows[0]?.targetName).toBeNull();
    expect(withNames.rows[0]?.targetName).toBe('Cuenta read-a');
    expect(credentials.rows[0]?.targetName).toBe('Cuenta read-a · Acceso principal');
  });

  it('resolves the name of a person target for everyone', async () => {
    const page = await read(orgA, {
      scope: { kind: 'subtree', readerId: orgA.leader },
      category: 'people',
    });

    expect(page.rows[0]).toMatchObject({ action: 'user.invited', targetName: 'Operadora read-a' });
  });

  it.each([
    ['reveal', ['credential.revealed']],
    ['totp', ['credential.totp_code_issued']],
    ['share', ['share.granted']],
    ['people', ['user.invited']],
    ['session', ['auth.login_failed']],
    ['denied', ['authz.denied', 'auth.login_failed']],
  ] as const)('filters the %s category', async (category, expected) => {
    const page = await read(orgA, { category });

    expect(actions(page.rows)).toEqual(expected);
  });

  it('filters by period', async () => {
    const future = new Date(Date.now() + 60_000);

    expect((await read(orgA, { since: future })).rows).toEqual([]);
  });

  it('searches the actor name and the action, case-insensitively', async () => {
    expect(actions((await read(orgA, { search: 'líder' })).rows)).toEqual([
      'credential.totp_code_issued',
    ]);
    expect(actions((await read(orgA, { search: 'GRANTED' })).rows)).toEqual(['share.granted']);
  });

  it('treats search wildcards literally instead of as patterns', async () => {
    // Como patrón, `Ra_z` y `R%z` coincidirían con «Raíz»; como texto literal no coincide nada.
    expect((await read(orgA, { search: '%' })).rows).toEqual([]);
    expect((await read(orgA, { search: 'Ra_z' })).rows).toEqual([]);
    expect((await read(orgA, { search: 'R%z' })).rows).toEqual([]);
    expect((await read(orgA, { search: 'Raíz' })).rows).not.toEqual([]);
    expect((await read(orgA, { search: "x' or '1'='1" })).rows).toEqual([]);
  });

  it('pages through the events without repeating or skipping any', async () => {
    const seen: string[] = [];
    let beforeSeq: bigint | null = null;
    for (let pages = 0; pages < 10; pages += 1) {
      const page = await read(orgA, { limit: 2, beforeSeq });
      seen.push(...page.rows.map((row) => String(row.seq)));
      if (page.nextBeforeSeq === null) break;
      beforeSeq = page.nextBeforeSeq;
    }

    expect(seen).toEqual(['6', '5', '4', '3', '2', '1']);
  });

  it('reports the head of the chain of the organization in context only', async () => {
    const head = await inOrg(orgA, () => reader.chainHead());
    const other = await inOrg(orgB, () => reader.chainHead());

    expect(head.lastSeq).toBe(6n);
    expect(head.lastHash).toMatch(/^[0-9a-f]{64}$/);
    expect(other.lastSeq).toBe(1n);
    expect(other.lastHash).not.toBe(head.lastHash);
  });
});

describe('PgAuditEventReader: deep hierarchy and managed resources', () => {
  let orgC: Organization;
  let middle: string;
  let grandchild: string;
  let unmanagedAccount: string;
  let unmanagedCredential: string;

  beforeAll(async () => {
    orgC = await seedOrganization('read-c');
    // Raíz → líder → intermedia → nieta: la nieta está a dos niveles del líder.
    middle = await insertUser(orgC.id, 'middle-read-c', 'Intermedia read-c', 3, orgC.leader);
    grandchild = await insertUser(orgC.id, 'grand-read-c', 'Nieta read-c', 3, middle);
    unmanagedAccount = await insertId(
      `insert into accounts (organization_id, platform_id, display_name, created_by)
       values ($1, (select id from platforms where organization_id is null limit 1), 'Ajena', $2)
       returning id`,
      [orgC.id, orgC.root],
    );
    unmanagedCredential = await insertId(
      `insert into credentials (organization_id, account_id, label, kind, created_by)
       values ($1, $2, 'Acceso ajeno', 'password', $3) returning id`,
      [orgC.id, unmanagedAccount, orgC.root],
    );
    // Una compartición MANAGE ya revocada no hace gestora a la intermedia.
    const revoked = await grantManage(orgC.id, unmanagedAccount, middle, orgC.root);
    await db.admin.query('update shares set revoked_at = now(), revoked_by = $2 where id = $1', [
      revoked,
      orgC.root,
    ]);
    // Y una compartición vigente de un nivel menor tampoco: solo MANAGE hace gestor.
    await db.admin.query(
      `insert into shares (organization_id, resource_type, resource_id, grantee_type, grantee_id, level, granted_by)
       values ($1, 'account', $2, 'user', $3, 'VIEW', $4)`,
      [orgC.id, unmanagedAccount, middle, orgC.root],
    );

    await record(orgC, {
      action: 'credential.totp_code_issued',
      actorId: asUserId(grandchild),
      targetType: 'credential',
      targetId: unmanagedCredential,
    });
    await record(orgC, {
      action: 'credential.revealed',
      actorId: asUserId(orgC.peer),
      targetType: 'credential',
      targetId: orgC.credentialId,
    });
    await record(orgC, {
      action: 'credential.revealed',
      actorId: asUserId(orgC.peer),
      targetType: 'credential',
      targetId: unmanagedCredential,
    });
    await record(orgC, {
      action: 'share.revoked',
      actorId: asUserId(orgC.peer),
      targetType: 'account',
      targetId: orgC.accountId,
    });
    await record(orgC, {
      action: 'user.suspended',
      actorId: asUserId(orgC.root),
      targetType: 'user',
      targetId: orgC.peer,
    });
  });

  it('reaches people two levels below the reader', async () => {
    const page = await read(orgC, { scope: { kind: 'subtree', readerId: orgC.leader } });

    expect(page.rows.map((row) => row.actorName)).toContain('Nieta read-c');
  });

  it('includes what others did on the accounts and credentials the reader manages, and nothing else', async () => {
    const page = await read(orgC, { scope: { kind: 'subtree', readerId: orgC.leader } });

    // Del par solo entran el revelado de la credencial de la cuenta que el líder gestiona y el retiro de la
    // compartición de esa cuenta; el revelado de la credencial ajena y lo hecho por la Raíz sobre el par, no.
    expect(actions(page.rows)).toEqual([
      'share.revoked',
      'credential.revealed',
      'credential.totp_code_issued',
    ]);
    expect(page.rows.map((row) => row.targetId)).toEqual([
      orgC.accountId,
      orgC.credentialId,
      unmanagedCredential,
    ]);
  });

  it('does not treat a revoked MANAGE share or a lower level as managing the resource', async () => {
    const page = await read(orgC, { scope: { kind: 'subtree', readerId: middle } });

    expect(
      page.rows.some(
        (row) => row.targetId === unmanagedCredential && row.actorId === asUserId(orgC.peer),
      ),
    ).toBe(false);
  });

  it('gives a reader of the whole organization every event, including those without a managed link', async () => {
    const wide = await read(orgC);
    const root = await read(orgC, { scope: { kind: 'subtree', readerId: orgC.root } });

    expect(wide.rows).toHaveLength(5);
    // La Raíz es la cabeza de todo el árbol: en alcance de subárbol ve a todos los demás.
    expect(actions(root.rows)).toEqual(actions(wide.rows));
  });
});

describe('PgAuditEventReader: mail, groups and expiry in the managed scope', () => {
  let orgD: Organization;
  let middle: string;
  let groupAccount: string;
  let groupCredential: string;
  let expiredCredential: string;
  let middleOnlyAccount: string;
  let ownedView: string;
  let ownedSource: string;
  let middleOnlyView: string;
  let middleOnlySource: string;
  let unmanagedSource: string;

  const account = (name: string) =>
    insertId(
      `insert into accounts (organization_id, platform_id, display_name, created_by)
       values ($1, (select id from platforms where organization_id is null limit 1), $2, $3)
       returning id`,
      [orgD.id, name, orgD.root],
    );
  const credentialOf = (accountId: string, label: string) =>
    insertId(
      `insert into credentials (organization_id, account_id, label, kind, created_by)
       values ($1, $2, $3, 'password', $4) returning id`,
      [orgD.id, accountId, label, orgD.root],
    );
  const source = (address: string) =>
    insertId(
      `insert into mail_sources (organization_id, channel, address, display_name, created_by)
       values ($1, 'mail', $2, 'Buzón', $3) returning id`,
      [orgD.id, address, orgD.root],
    );
  const view = (sourceId: string, name: string) =>
    insertId(
      `insert into mail_views (organization_id, source_id, name, created_by)
       values ($1, $2, $3, $4) returning id`,
      [orgD.id, sourceId, name, orgD.root],
    );
  const share = (
    resourceType: string,
    resourceId: string,
    granteeType: 'user' | 'group',
    granteeId: string,
    expiresAt: Date | null = null,
  ) =>
    db.admin.query(
      `insert into shares (organization_id, resource_type, resource_id, grantee_type, grantee_id, level, granted_by, expires_at)
       values ($1, $2, $3, $4, $5, 'MANAGE', $6, $7)`,
      [orgD.id, resourceType, resourceId, granteeType, granteeId, orgD.root, expiresAt],
    );
  const byPeer = (overrides: Partial<AuditEventInput>) =>
    record(orgD, { actorId: asUserId(orgD.peer), ...overrides });

  beforeAll(async () => {
    orgD = await seedOrganization('read-d');
    middle = await insertUser(orgD.id, 'middle-read-d', 'Intermedia read-d', 3, orgD.leader);

    // MANAGE heredado por un grupo del que el líder es miembro.
    const group = await insertId(
      'insert into groups (organization_id, name, created_by) values ($1, $2, $3) returning id',
      [orgD.id, 'Grupo read-d', orgD.root],
    );
    await db.admin.query(
      `insert into group_memberships (organization_id, group_id, user_id, role, added_by)
       values ($1, $2, $3, 'member', $4)`,
      [orgD.id, group, orgD.leader, orgD.root],
    );
    groupAccount = await account('Por grupo');
    groupCredential = await credentialOf(groupAccount, 'Acceso por grupo');
    await share('account', groupAccount, 'group', group);

    // MANAGE vencido: ya no hace gestor al líder.
    const expiredAccount = await account('Vencida');
    expiredCredential = await credentialOf(expiredAccount, 'Acceso vencido');
    await share('account', expiredAccount, 'user', orgD.leader, new Date('2000-01-01T00:00:00Z'));

    // Recursos que gestiona solo la subordinada del líder: no son «propios» del líder.
    middleOnlyAccount = await account('Solo de la intermedia');
    await share('account', middleOnlyAccount, 'user', middle);
    middleOnlySource = await source('solo-intermedia@read-d.example');
    middleOnlyView = await view(middleOnlySource, 'Vista de la intermedia');
    await share('mail_view', middleOnlyView, 'user', middle);

    // Correo que el líder gestiona: una vista y, aparte, una fuente completa.
    const viewSource = await source('vista@read-d.example');
    ownedView = await view(viewSource, 'Vista del líder');
    await share('mail_view', ownedView, 'user', orgD.leader);
    ownedSource = await source('fuente@read-d.example');
    await share('mail_source', ownedSource, 'user', orgD.leader);
    unmanagedSource = await source('ajena@read-d.example');

    const itemId = '0198eeee-0000-7000-8000-0000000000a1';
    await byPeer({
      action: 'inbound.reset_revealed',
      targetType: 'inbound_item',
      targetId: itemId,
      metadata: { sourceId: viewSource, viewId: ownedView, reason: 'x' },
    });
    await byPeer({
      action: 'inbound.mail_deleted',
      targetType: 'inbound_receipt',
      targetId: itemId,
      metadata: { sourceId: ownedSource },
    });
    await byPeer({
      action: 'inbound.reset_revealed',
      targetType: 'inbound_item',
      targetId: itemId,
      metadata: { sourceId: middleOnlySource, viewId: middleOnlyView, reason: 'x' },
    });
    await byPeer({
      action: 'inbound.mail_deleted',
      targetType: 'inbound_receipt',
      targetId: itemId,
      metadata: { sourceId: unmanagedSource },
    });
    await byPeer({
      action: 'credential.revealed',
      targetType: 'credential',
      targetId: groupCredential,
    });
    await byPeer({
      action: 'credential.revealed',
      targetType: 'credential',
      targetId: expiredCredential,
    });
    await byPeer({ action: 'share.granted', targetType: 'account', targetId: middleOnlyAccount });
  });

  const readAs = (readerId: string) =>
    read(orgD, { scope: { kind: 'subtree', readerId } }).then((page) =>
      page.rows.map(
        (row) =>
          `${row.action}:${String(row.targetId)}:${String(row.metadata.viewId ?? row.metadata.sourceId ?? '')}`,
      ),
    );

  it('includes mail events on a view or a source the reader manages, linked by their metadata', async () => {
    const events = await readAs(orgD.leader);

    expect(events.filter((event) => event.startsWith('inbound.'))).toHaveLength(2);
    expect(events.join('\n')).toContain(ownedView);
    expect(events.join('\n')).toContain(ownedSource);
    expect(events.join('\n')).not.toContain(middleOnlyView);
    expect(events.join('\n')).not.toContain(unmanagedSource);
  });

  it('includes what was done on a resource managed through a group', async () => {
    expect((await readAs(orgD.leader)).some((event) => event.includes(groupCredential))).toBe(true);
  });

  it('ignores a MANAGE share that has expired', async () => {
    expect((await readAs(orgD.leader)).some((event) => event.includes(expiredCredential))).toBe(
      false,
    );
  });

  it('counts only the resources the reader manages, not those of their subordinates', async () => {
    const asLeader = await readAs(orgD.leader);
    const asMiddle = await readAs(middle);

    expect(asLeader.some((event) => event.includes(middleOnlyAccount))).toBe(false);
    expect(asLeader.some((event) => event.includes(middleOnlyView))).toBe(false);
    // La subordinada sí ve lo que ella gestiona.
    expect(asMiddle.some((event) => event.includes(middleOnlyAccount))).toBe(true);
    expect(asMiddle.some((event) => event.includes(middleOnlyView))).toBe(true);
  });
});
