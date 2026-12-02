/**
 * SENSIBLE (ruta protegida: integraciones, permisos, aislamiento y auditoría). Esta prueba la debe revisar una persona.
 * COD-27 contra PostgreSQL real con el rol de la aplicación y el motor de acceso de verdad: quien pierde
 * `alerts.security.manage` porque le quitaron o archivaron un rol deja de estar vinculada, con rastro del sistema y sin
 * el chat; quien lo conserva no se toca, y una organización nunca desvincula a las personas de otra.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { PgRoleRepository } from '../src/modules/access/index.js';
import { PgAuditEventRepository, RecordAuditEvent } from '../src/modules/audit/index.js';
import {
  AccessSecurityAlertPermission,
  PgAlertRecipientStore,
  ReleaseRecipientsWithoutPermission,
} from '../src/modules/integrations/index.js';
import { PgOrganizationLister } from '../src/modules/maintenance/index.js';
import { PgTenantScope, PgUnitOfWork } from '../src/modules/organization/index.js';
import { AsyncLocalRequestContext } from '../src/shared/infrastructure/async-local-request-context.js';
import { UuidV7Generator } from '../src/shared/infrastructure/uuid-v7-generator.js';
import { createTestDatabase } from './support/database.js';
import type { TestDatabase } from './support/database.js';

let db: TestDatabase;
const requestContext = new AsyncLocalRequestContext();
let uow: PgUnitOfWork;

const CHAT_ID_BASE = 777000;
let chatCounter = 0;
const nextChatId = (): string => String(CHAT_ID_BASE + (chatCounter += 1));

interface Fixture {
  readonly organization: string;
  readonly holder: string;
  readonly loser: string;
  readonly roleId: string;
}

beforeAll(async () => {
  db = await createTestDatabase(inject('adminUrl'));
  uow = new PgUnitOfWork(db.appPool, requestContext, db.independentPool);
});

afterAll(async () => {
  await db.close();
});

function releaser(): ReleaseRecipientsWithoutPermission {
  const ids = new UuidV7Generator();
  return new ReleaseRecipientsWithoutPermission({
    organizations: new PgOrganizationLister(db.appPool),
    scope: new PgTenantScope(requestContext, uow),
    recipients: new PgAlertRecipientStore(uow),
    permission: new AccessSecurityAlertPermission(new PgRoleRepository(uow)),
    audit: new RecordAuditEvent({
      repository: new PgAuditEventRepository(uow),
      context: requestContext,
      ids,
    }),
    ids,
  });
}

async function insertUser(
  organization: string,
  email: string,
  rank: number,
  managerId: string | null,
): Promise<string> {
  const result = await db.admin.query<{ id: string }>(
    `insert into users (organization_id, email, display_name, rank, status, managed_by, created_by)
     values ($1, $2, $3, $4, 'active', $5, $5) returning id`,
    [organization, email, email, rank, managerId],
  );
  const id = result.rows[0]?.id;
  if (id === undefined) throw new Error('seed failed');
  return id;
}

/** Una organización con dos Administradores vinculados; ambos tienen el permiso por el mismo rol de la prueba. */
async function seedFixture(slug: string): Promise<Fixture> {
  const organization = await db.seedOrganization(slug);
  const root = await insertUser(organization, `root-${slug}@example.test`, 0, null);
  const holder = await insertUser(organization, `holder-${slug}@example.test`, 1, root);
  const loser = await insertUser(organization, `loser-${slug}@example.test`, 1, root);
  const role = await db.admin.query<{ id: string }>(
    `insert into roles (organization_id, name, is_system, permissions, created_by)
     values ($1, 'Avisos de seguridad', false, array['alerts.security.manage'], $2) returning id`,
    [organization, root],
  );
  const roleId = role.rows[0]?.id;
  if (roleId === undefined) throw new Error('seed failed');
  for (const user of [holder, loser]) {
    await db.admin.query(
      'insert into user_roles (organization_id, user_id, role_id, granted_by) values ($1, $2, $3, $4)',
      [organization, user, roleId, root],
    );
    await db.admin.query(
      `insert into alert_recipients (organization_id, user_id, status, chat_id, linked_at)
       values ($1, $2, 'linked', $3, now())`,
      [organization, user, nextChatId()],
    );
  }
  return { organization, holder, loser, roleId };
}

const statusOf = async (organization: string, user: string) =>
  (
    await db.admin.query<{ status: string; chat_id: string | null }>(
      'select status, chat_id from alert_recipients where organization_id = $1 and user_id = $2',
      [organization, user],
    )
  ).rows[0];

describe('ReleaseRecipientsWithoutPermission contra la base real', () => {
  it('no toca a nadie mientras todas las personas conservan el permiso', async () => {
    const fixture = await seedFixture('release-keep');

    const summary = await releaser().execute();

    expect(summary.failedOrganizations).toEqual([]);
    expect((await statusOf(fixture.organization, fixture.holder))?.status).toBe('linked');
    expect((await statusOf(fixture.organization, fixture.loser))?.status).toBe('linked');
  });

  it('desvincula a quien perdió el permiso al quitársele el rol, sin el chat, y deja rastro del sistema', async () => {
    const fixture = await seedFixture('release-role-removed');
    await db.admin.query('delete from user_roles where user_id = $1', [fixture.loser]);

    const summary = await releaser().execute();

    expect(summary.released).toBeGreaterThanOrEqual(1);
    expect(await statusOf(fixture.organization, fixture.loser)).toEqual({
      status: 'unlinked',
      chat_id: null,
    });
    expect((await statusOf(fixture.organization, fixture.holder))?.status).toBe('linked');
    const events = await db.admin.query<{
      actor_id: string | null;
      target_id: string;
      metadata: Record<string, unknown>;
    }>(
      `select actor_id, target_id, metadata from audit_events
        where organization_id = $1 and action = 'integration.recipient_unlinked'`,
      [fixture.organization],
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]).toMatchObject({
      actor_id: null,
      target_id: fixture.loser,
      metadata: { self: false, reason: 'permission_lost' },
    });
    // El chat es dato personal: no sale en la auditoría.
    expect(JSON.stringify(events.rows)).not.toContain(String(CHAT_ID_BASE));
  });

  it('también desvincula a todas las personas cuando se archiva el rol que les daba el permiso', async () => {
    const fixture = await seedFixture('release-role-archived');
    await db.admin.query('update roles set archived_at = now() where id = $1', [fixture.roleId]);

    await releaser().execute();

    expect((await statusOf(fixture.organization, fixture.holder))?.status).toBe('unlinked');
    expect((await statusOf(fixture.organization, fixture.loser))?.status).toBe('unlinked');
  });

  // La suspensión es temporal: quien sigue teniendo el permiso conserva el vínculo aunque esté suspendida.
  it('no desvincula a una persona suspendida que conserva el permiso', async () => {
    const fixture = await seedFixture('release-suspended');
    await db.admin.query("update users set status = 'suspended' where id = $1", [fixture.holder]);

    await releaser().execute();

    expect((await statusOf(fixture.organization, fixture.holder))?.status).toBe('linked');
  });

  // SENSIBLE (revisión humana): quitarle el permiso a una organización no desvincula a las de otra.
  it('no desvincula a las personas de otra organización', async () => {
    const stripped = await seedFixture('release-iso-a');
    const untouched = await seedFixture('release-iso-b');
    await db.admin.query('update roles set archived_at = now() where id = $1', [stripped.roleId]);

    await releaser().execute();

    expect((await statusOf(stripped.organization, stripped.holder))?.status).toBe('unlinked');
    expect((await statusOf(untouched.organization, untouched.holder))?.status).toBe('linked');
    expect((await statusOf(untouched.organization, untouched.loser))?.status).toBe('linked');
  });

  it('una segunda pasada no repite la desvinculación ni su auditoría', async () => {
    const fixture = await seedFixture('release-idempotent');
    await db.admin.query('delete from user_roles where user_id = $1', [fixture.loser]);
    await releaser().execute();

    await releaser().execute();

    const events = await db.admin.query(
      `select 1 from audit_events where organization_id = $1 and action = 'integration.recipient_unlinked'`,
      [fixture.organization],
    );
    expect(events.rowCount).toBe(1);
  });
});
