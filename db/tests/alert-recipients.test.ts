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
let c: Tenant;
let d: Tenant;
let e: Tenant;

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
  c = await seedTenant(db.appUrl, db.adminUrl, 'c');
  d = await seedTenant(db.appUrl, db.adminUrl, 'd');
  e = await seedTenant(db.appUrl, db.adminUrl, 'e');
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

describe('alert_recipients: el chat se borra al dejar de poder recibir avisos (0053)', () => {
  async function linkedUser(userId: string, chatId: string): Promise<void> {
    const tenant = [a, b, c, d, e].find((candidate) =>
      [candidate.rootId, candidate.adminId, candidate.operatorId].includes(userId),
    );
    if (!tenant) throw new Error('unknown user');
    expect(await recipientOutcome(tenant, linked(userId, chatId))).toBe(NO_FAILURE);
  }

  async function rowOfIn(
    tenant: Tenant,
    userId: string,
  ): Promise<{ status: string; chat_id: string | null }> {
    const { rows } = await admin.query<{ status: string; chat_id: string | null }>(
      'select status, chat_id from alert_recipients where organization_id = $1 and user_id = $2',
      [tenant.orgId, userId],
    );
    return rows[0] ?? { status: 'missing', chat_id: null };
  }

  async function rowOf(userId: string): Promise<{ status: string; chat_id: string | null }> {
    const { rows } = await admin.query<{ status: string; chat_id: string | null }>(
      'select status, chat_id from alert_recipients where organization_id = $1 and user_id = $2',
      [c.orgId, userId],
    );
    const row = rows[0];
    if (!row) throw new Error('recipient row missing');
    return row;
  }

  it('desactivar a la persona borra su chat y conserva la fila', async () => {
    await linkedUser(c.adminId, '9001');

    await sqlState(
      app,
      "update users set status = 'deactivated' where id = $1",
      [c.adminId],
      c.orgId,
    );

    expect(await rowOf(c.adminId)).toEqual({ status: 'unlinked', chat_id: null });
  });

  it('bajarla de Administrador a un rango menor borra su chat', async () => {
    await linkedUser(c.operatorId, '9002');

    await sqlState(app, 'update users set rank = 3 where id = $1', [c.operatorId], c.orgId);

    expect(await rowOf(c.operatorId)).toEqual({ status: 'unlinked', chat_id: null });
  });

  it('suspenderla, o cambiar otra cosa suya, no borra el chat', async () => {
    await linkedUser(c.rootId, '9003');

    await sqlState(app, "update users set status = 'suspended' where id = $1", [c.rootId], c.orgId);
    await sqlState(
      app,
      "update users set display_name = 'Raíz' where id = $1",
      [c.rootId],
      c.orgId,
    );

    expect(await rowOf(c.rootId)).toEqual({ status: 'linked', chat_id: '9003' });
  });

  it('un Administrador (rango 1) conserva el chat al cambiar de rango entre 0 y 1', async () => {
    await linkedUser(d.operatorId, '9004');

    await sqlState(app, 'update users set rank = 1 where id = $1', [d.operatorId], d.orgId);

    expect(await rowOfIn(d, d.operatorId)).toEqual({ status: 'linked', chat_id: '9004' });
  });

  it('el rango 2 ya no puede recibir avisos y también pierde el chat', async () => {
    await sqlState(app, 'update users set rank = 2 where id = $1', [d.operatorId], d.orgId);

    expect(await rowOfIn(d, d.operatorId)).toEqual({ status: 'unlinked', chat_id: null });
  });

  // Hallazgo de un juez: la recuperación de la Raíz deja a la persona `invited` y su chat pudo vincularse con una
  // sesión comprometida.
  it('pasar a `invited` (recuperación de la Raíz) borra el chat', async () => {
    await linkedUser(d.rootId, '9005');

    await sqlState(app, "update users set status = 'invited' where id = $1", [d.rootId], d.orgId);

    expect(await rowOfIn(d, d.rootId)).toEqual({ status: 'unlinked', chat_id: null });
  });

  it('también libera a quien esperaba un código', async () => {
    const inserted = await sqlState(
      app,
      `insert into alert_recipients (organization_id, user_id, status, link_code_hash, link_expires_at)
       values ($1, $2, 'pending', $3, $4)`,
      [d.orgId, d.adminId, sha256('pendiente'), CODE_EXPIRES_AT],
      d.orgId,
    );
    expect(inserted).toBe(NO_FAILURE);

    await sqlState(
      app,
      "update users set status = 'deactivated' where id = $1",
      [d.adminId],
      d.orgId,
    );

    const { rows } = await admin.query<{ status: string; link_code_hash: Buffer | null }>(
      'select status, link_code_hash from alert_recipients where organization_id = $1 and user_id = $2',
      [d.orgId, d.adminId],
    );
    expect(rows).toEqual([{ status: 'unlinked', link_code_hash: null }]);
  });

  // SENSIBLE (revisión humana): desactivar a alguien de una organización nunca toca a las de otra.
  it('no toca los destinatarios de otra organización', async () => {
    await linkedUser(e.adminId, '9006');
    await sqlState(
      app,
      "update users set status = 'deactivated' where id = $1",
      [b.operatorId],
      b.orgId,
    );

    expect(await rowOfIn(e, e.adminId)).toEqual({ status: 'linked', chat_id: '9006' });
  });

  // SENSIBLE (revisión humana): desactivar a una persona no suelta el chat de sus compañeras de la misma organización.
  it('solo libera a la persona que cambió, no a sus compañeras', async () => {
    await linkedUser(e.operatorId, '9007');
    await linkedUser(e.rootId, '9008');

    await sqlState(
      app,
      "update users set status = 'deactivated' where id = $1",
      [e.operatorId],
      e.orgId,
    );

    expect(await rowOfIn(e, e.operatorId)).toEqual({ status: 'unlinked', chat_id: null });
    expect(await rowOfIn(e, e.rootId)).toEqual({ status: 'linked', chat_id: '9008' });
    expect(await rowOfIn(e, e.adminId)).toEqual({ status: 'linked', chat_id: '9006' });
  });
});
