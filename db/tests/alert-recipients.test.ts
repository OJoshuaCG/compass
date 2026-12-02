import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Client } from 'pg';
import { connect, createMigratedDatabase, inOrg, seedTenant, sha256, sqlState } from './helpers.js';
import type { Tenant } from './helpers.js';

// Pruebas de la migración 0052 (COD-25, ADR 0047): tabla `alert_recipients`.

const NO_FAILURE = 'none';
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const NO_PRIVILEGE = '42501';
const RLS_VIOLATION = '42501';
const CODE_EXPIRES_AT = '2030-01-01T00:00:00Z';

let admin: Client;
let app: Client;
let worker: Client;
let a: Tenant;
let b: Tenant;

interface RecipientOverrides {
  userId?: string;
  status?: string;
  chatId?: string | null;
  codeHash?: Buffer | null;
  expiresAt?: string | null;
  eventCodes?: string[];
}

function pending(userId: string, codeText: string): RecipientOverrides {
  return { userId, status: 'pending', codeHash: sha256(codeText), expiresAt: CODE_EXPIRES_AT };
}

function linked(userId: string, chatId: string): RecipientOverrides {
  return { userId, status: 'linked', chatId };
}

const ALL_EVENT_CODES = [
  'emergency_access_granted',
  'totp_exported',
  'root_transfer',
  'emergency_code_used',
  'reveal_limit_exceeded',
];

async function recipientOutcome(tenant: Tenant, overrides: RecipientOverrides): Promise<string> {
  return sqlState(
    app,
    `insert into alert_recipients
       (organization_id, user_id, status, chat_id, link_code_hash, link_expires_at, event_codes)
     values ($1, $2, $3, $4, $5, $6, $7::text[])`,
    [
      tenant.orgId,
      overrides.userId ?? tenant.adminId,
      overrides.status ?? 'unlinked',
      overrides.chatId ?? null,
      overrides.codeHash ?? null,
      overrides.expiresAt ?? null,
      overrides.eventCodes ?? ALL_EVENT_CODES,
    ],
    tenant.orgId,
  );
}

beforeAll(async () => {
  const db = await createMigratedDatabase(inject('adminUrl'));
  a = await seedTenant(db.appUrl, db.adminUrl, 'a');
  b = await seedTenant(db.appUrl, db.adminUrl, 'b');
  admin = await connect(db.adminUrl);
  app = await connect(db.appUrl);
  worker = await connect(db.workerUrl);
});

afterAll(async () => {
  await admin.end();
  await app.end();
  await worker.end();
});

describe('alert_recipients: structure', () => {
  it('accepts each valid state', async () => {
    expect(await recipientOutcome(a, pending(a.adminId, 'code-1'))).toBe(NO_FAILURE);
    expect(await recipientOutcome(a, linked(a.operatorId, '123456789'))).toBe(NO_FAILURE);
    expect(await recipientOutcome(a, { userId: a.rootId, status: 'unlinked' })).toBe(NO_FAILURE);
  });

  it('keeps chat and code consistent with the status', async () => {
    expect(await recipientOutcome(b, { userId: b.adminId, status: 'linked' })).toBe(
      CHECK_VIOLATION,
    );
    expect(await recipientOutcome(b, { userId: b.adminId, chatId: '1' })).toBe(CHECK_VIOLATION);
    expect(await recipientOutcome(b, { userId: b.adminId, status: 'pending' })).toBe(
      CHECK_VIOLATION,
    );
    expect(await recipientOutcome(b, { ...linked(b.adminId, '1'), codeHash: sha256('x') })).toBe(
      CHECK_VIOLATION,
    );
    expect(await recipientOutcome(b, { ...pending(b.adminId, 'x'), chatId: '1' })).toBe(
      CHECK_VIOLATION,
    );
  });

  it('rejects a chat id that is not a Telegram integer and a code hash of the wrong size', async () => {
    expect(await recipientOutcome(b, linked(b.adminId, 'no-es-numero'))).toBe(CHECK_VIOLATION);
    expect(await recipientOutcome(b, linked(b.adminId, '1'.repeat(21)))).toBe(CHECK_VIOLATION);
    expect(
      await recipientOutcome(b, {
        userId: b.adminId,
        status: 'pending',
        codeHash: Buffer.from('corto'),
        expiresAt: CODE_EXPIRES_AT,
      }),
    ).toBe(CHECK_VIOLATION);
  });

  it('only accepts event codes from the closed list', async () => {
    expect(await recipientOutcome(b, { userId: b.adminId, eventCodes: ['inventado'] })).toBe(
      CHECK_VIOLATION,
    );
    expect(
      await recipientOutcome(b, {
        userId: b.adminId,
        eventCodes: ['emergency_access_granted', 'root_transfer'],
      }),
    ).toBe(NO_FAILURE);
  });

  it('allows one row per person and one linked person per chat inside an organization', async () => {
    expect(await recipientOutcome(a, { userId: a.adminId })).toBe(UNIQUE_VIOLATION);
    expect(await recipientOutcome(b, linked(b.operatorId, '555'))).toBe(NO_FAILURE);
    expect(await recipientOutcome(b, linked(b.rootId, '555'))).toBe(UNIQUE_VIOLATION);
  });

  it('allows the same chat in another organization and rejects a person of another organization', async () => {
    expect(await recipientOutcome(b, linked(b.rootId, '123456789'))).toBe(NO_FAILURE);
    expect(await recipientOutcome(a, { userId: b.adminId })).toBe(FOREIGN_KEY_VIOLATION);
  });
});

describe('alert_recipients: privileges and isolation', () => {
  it('lets the API change its state but not the person or the organization, and never delete', async () => {
    for (const column of ['user_id', 'organization_id', 'id', 'created_at']) {
      const outcome = await sqlState(
        app,
        `update alert_recipients set ${column} = ${column} where organization_id = $1`,
        [a.orgId],
        a.orgId,
      );
      expect(outcome, column).toBe(NO_PRIVILEGE);
    }
    expect(
      await sqlState(
        app,
        "update alert_recipients set status = 'unlinked', chat_id = null, link_code_hash = null, link_expires_at = null where user_id = $1",
        [a.operatorId],
        a.orgId,
      ),
    ).toBe(NO_FAILURE);
    expect(await sqlState(app, 'delete from alert_recipients', [], a.orgId)).toBe(NO_PRIVILEGE);
    expect(await sqlState(app, 'truncate alert_recipients', [], a.orgId)).toBe(NO_PRIVILEGE);
  });

  it('hides the rows of another organization and rejects writing into it', async () => {
    const visibleToB = await inOrg(app, b.orgId, () =>
      app.query('select id from alert_recipients where user_id = $1', [a.adminId]),
    );
    expect(visibleToB.rowCount).toBe(0);

    const smuggled = await sqlState(
      app,
      `insert into alert_recipients (organization_id, user_id, status) values ($1, $2, 'unlinked')`,
      [a.orgId, a.platformId],
      b.orgId,
    );
    expect(smuggled).toBe(RLS_VIOLATION);
  });

  it('gives the inbound worker no access at all', async () => {
    expect(await sqlState(worker, 'select id from alert_recipients', [], a.orgId)).toBe(
      NO_PRIVILEGE,
    );
  });
});
