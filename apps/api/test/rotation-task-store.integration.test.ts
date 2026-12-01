/**
 * SENSIBLE (ruta protegida: bóveda, aislamiento y auditoría). Esta prueba la debe revisar una persona.
 *
 * Protege contra PostgreSQL real el almacén de tareas de rotación: el alcance de la lectura, las vistas, la
 * paginación sin repetidos ni saltos, el cierre según qué versión nueva se registró (contraseña o segundo factor)
 * y que ninguna operación cruce de una organización a otra.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { PgRotationTaskStore } from '../src/modules/vault/index.js';
import type { RotationTaskReadQuery } from '../src/modules/vault/index.js';
import { PgUnitOfWork } from '../src/modules/organization/index.js';
import { AsyncLocalRequestContext } from '../src/shared/infrastructure/async-local-request-context.js';
import { contextFor } from './support/context.js';
import { createTestDatabase } from './support/database.js';
import type { TestDatabase } from './support/database.js';

let db: TestDatabase;
const requestContext = new AsyncLocalRequestContext();
let uow: PgUnitOfWork;
let store: PgRotationTaskStore;

interface Organization {
  id: string;
  root: string;
  other: string;
  accountId: string;
}
let orgA: Organization;
let orgB: Organization;

const NOW = new Date('2026-12-01T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const at = (hoursFromNow: number): Date => new Date(NOW.getTime() + hoursFromNow * HOUR_MS);

const insertId = async (sql: string, params: unknown[]): Promise<string> => {
  const result = await db.admin.query<{ id: string }>(sql, params);
  const id = result.rows[0]?.id;
  if (id === undefined) throw new Error('seed failed');
  return id;
};

async function seedOrganization(slug: string): Promise<Organization> {
  const id = await db.seedOrganization(slug);
  const root = await insertId(
    `insert into users (organization_id, email, display_name, rank) values ($1, $2, $3, 0) returning id`,
    [id, `root-${slug}@example.test`, `Raíz ${slug}`],
  );
  const other = await insertId(
    `insert into users (organization_id, email, display_name, rank, managed_by) values ($1, $2, $3, 2, $4) returning id`,
    [id, `other-${slug}@example.test`, `Otra ${slug}`, root],
  );
  const accountId = await insertId(
    `insert into accounts (organization_id, platform_id, display_name, created_by)
     values ($1, (select id from platforms where organization_id is null limit 1), $2, $3) returning id`,
    [id, `Cuenta ${slug}`, root],
  );
  return { id, root, other, accountId };
}

async function seedTask(
  organization: Organization,
  fields: {
    label: string;
    trigger: string;
    assignedTo: string;
    status?: 'pending' | 'in_progress' | 'done' | 'cancelled';
    dueAt: Date;
    completedAt?: Date;
    kind?: 'password' | 'password_totp';
    accountId?: string;
    credentialArchived?: boolean;
  },
): Promise<{ taskId: string; credentialId: string }> {
  const credentialId = await insertId(
    `insert into credentials (organization_id, account_id, label, kind, created_by, archived_at)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [
      organization.id,
      fields.accountId ?? organization.accountId,
      fields.label,
      fields.kind ?? 'password',
      organization.root,
      fields.credentialArchived === true ? NOW : null,
    ],
  );
  const status = fields.status ?? 'pending';
  const taskId = await insertId(
    `insert into rotation_tasks
       (organization_id, credential_id, trigger, triggered_by_user, assigned_to, priority, status, due_at, completed_at)
     values ($1, $2, $3, $4, $5, 'normal', $6, $7, $8) returning id`,
    [
      organization.id,
      credentialId,
      fields.trigger,
      organization.other,
      fields.assignedTo,
      status,
      fields.dueAt,
      status === 'done' ? (fields.completedAt ?? fields.dueAt) : null,
    ],
  );
  return { taskId, credentialId };
}

const inOrg = <T>(organization: Organization, fn: () => Promise<T>): Promise<T> =>
  requestContext.run(contextFor(organization.id), () => uow.run(fn));

const query = (overrides: Partial<RotationTaskReadQuery> = {}): RotationTaskReadQuery => ({
  scope: { kind: 'organization' },
  view: 'pending',
  now: NOW,
  limit: 100,
  cursor: null,
  ...overrides,
});

const read = (organization: Organization, overrides: Partial<RotationTaskReadQuery> = {}) =>
  inOrg(organization, () => store.list(query(overrides)));
const labels = (page: { rows: readonly { credentialLabel: string }[] }): string[] =>
  page.rows.map((row) => row.credentialLabel);

beforeAll(async () => {
  db = await createTestDatabase(inject('adminUrl'));
  uow = new PgUnitOfWork(db.appPool, requestContext, db.independentPool);
  store = new PgRotationTaskStore(uow);
  orgA = await seedOrganization('rot-a');
  orgB = await seedOrganization('rot-b');

  // Organización A: dos pendientes dentro de plazo, una vencida, una en curso vencida, dos completadas y una
  // cancelada, repartidas entre dos personas.
  await seedTask(orgA, {
    label: 'pend-soon',
    trigger: 'user_deactivated',
    assignedTo: orgA.root,
    dueAt: at(2),
  });
  await seedTask(orgA, {
    label: 'pend-later',
    trigger: 'manual',
    assignedTo: orgA.other,
    dueAt: at(10),
  });
  await seedTask(orgA, {
    label: 'late',
    trigger: 'share_revoked',
    assignedTo: orgA.root,
    dueAt: at(-3),
  });
  await seedTask(orgA, {
    label: 'late-running',
    trigger: 'age_policy',
    assignedTo: orgA.other,
    status: 'in_progress',
    dueAt: at(-1),
  });
  await seedTask(orgA, {
    label: 'done-old',
    trigger: 'manual',
    assignedTo: orgA.root,
    status: 'done',
    dueAt: at(-10),
    completedAt: at(-9),
  });
  await seedTask(orgA, {
    label: 'done-new',
    trigger: 'manual',
    assignedTo: orgA.root,
    status: 'done',
    dueAt: at(-5),
    completedAt: at(-1),
  });
  await seedTask(orgA, {
    label: 'cancelled',
    trigger: 'manual',
    assignedTo: orgA.root,
    status: 'cancelled',
    dueAt: at(1),
  });
  // Dos tareas con EXACTAMENTE el mismo plazo (las de una misma baja): el desempate por id importa al paginar.
  await seedTask(orgA, {
    label: 'tie-a',
    trigger: 'user_deactivated',
    assignedTo: orgA.root,
    dueAt: at(7),
  });
  await seedTask(orgA, {
    label: 'tie-b',
    trigger: 'user_deactivated',
    assignedTo: orgA.root,
    dueAt: at(7),
  });
  // Credencial y cuenta archivadas: no se pueden atender, no deben quedar en el panel.
  await seedTask(orgA, {
    label: 'archived-credential',
    trigger: 'manual',
    assignedTo: orgA.root,
    dueAt: at(4),
    credentialArchived: true,
  });
  const archivedAccount = await insertId(
    `insert into accounts (organization_id, platform_id, display_name, created_by, status, archived_at)
     values ($1, (select id from platforms where organization_id is null limit 1), 'Archivada', $2, 'archived', $3)
     returning id`,
    [orgA.id, orgA.root, NOW],
  );
  await seedTask(orgA, {
    label: 'archived-account',
    trigger: 'manual',
    assignedTo: orgA.root,
    dueAt: at(4),
    accountId: archivedAccount,
  });
  await seedTask(orgB, {
    label: 'b-pending',
    trigger: 'manual',
    assignedTo: orgB.root,
    dueAt: at(3),
  });
});

afterAll(async () => {
  await db.close();
});

describe('PgRotationTaskStore.list', () => {
  it('splits pending, overdue and completed, most urgent first and most recently closed first', async () => {
    expect(labels(await read(orgA, { view: 'pending' }))).toEqual([
      'pend-soon',
      'tie-a',
      'tie-b',
      'pend-later',
    ]);
    expect(labels(await read(orgA, { view: 'overdue' }))).toEqual(['late', 'late-running']);
    expect(labels(await read(orgA, { view: 'completed' }))).toEqual(['done-new', 'done-old']);
  });

  it('leaves out the tasks of an archived credential or account, which nobody can attend', async () => {
    for (const view of ['pending', 'overdue', 'completed'] as const) {
      const names = labels(await read(orgA, { view }));

      expect(names).not.toContain('archived-credential');
      expect(names).not.toContain('archived-account');
    }
  });

  it('limits a person to the tasks assigned to them', async () => {
    const page = await read(orgA, { scope: { kind: 'assignee', userId: orgA.other } });

    expect(labels(page)).toEqual(['pend-later']);
  });

  it('never returns the tasks of another organization, whatever the scope', async () => {
    const wide = await read(orgA, { view: 'pending' });
    const foreignAssignee = await read(orgA, { scope: { kind: 'assignee', userId: orgB.root } });

    expect(labels(wide)).not.toContain('b-pending');
    expect(foreignAssignee.rows).toEqual([]);
    expect(labels(await read(orgB, { view: 'pending' }))).toEqual(['b-pending']);
  });

  it('returns names and the person who triggered the task, and no secret fields', async () => {
    const [row] = (await read(orgA, { view: 'pending' })).rows;

    expect(row).toMatchObject({
      credentialLabel: 'pend-soon',
      accountName: 'Cuenta rot-a',
      trigger: 'user_deactivated',
      triggeredByName: 'Otra rot-a',
      assignedToName: 'Raíz rot-a',
    });
    expect(Object.keys(row ?? {})).not.toEqual(
      expect.arrayContaining(['password', 'secret', 'ciphertext']),
    );
  });

  it('pages without repeating or skipping any task, in both orders', async () => {
    for (const view of ['pending', 'overdue', 'completed'] as const) {
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let pages = 0; pages < 5; pages += 1) {
        const page = await read(orgA, { view, limit: 1, cursor });
        seen.push(...labels(page));
        if (page.nextCursor === null) break;
        cursor = page.nextCursor;
      }
      expect(seen).toEqual(labels(await read(orgA, { view })));
    }
  });

  it('ignores a manipulated cursor and returns the first page', async () => {
    const first = await read(orgA, { view: 'pending', limit: 1 });

    for (const cursor of ['%%%', Buffer.from('["x","y"]').toString('base64url')]) {
      expect(labels(await read(orgA, { view: 'pending', limit: 1, cursor }))).toEqual(
        labels(first),
      );
    }
  });
});

describe('PgRotationTaskStore.completeOpenTasks', () => {
  async function stateOf(taskId: string): Promise<{ status: string; completedAt: Date | null }> {
    const result = await db.admin.query<{ status: string; completed_at: Date | null }>(
      'select status, completed_at from rotation_tasks where id = $1',
      [taskId],
    );
    return {
      status: result.rows[0]?.status ?? '',
      completedAt: result.rows[0]?.completed_at ?? null,
    };
  }

  it.each([['user_deactivated'], ['share_revoked'], ['manual'], ['age_policy']])(
    'closes a %s task when a new password is registered',
    async (trigger) => {
      const { taskId, credentialId } = await seedTask(orgA, {
        label: `pw-${trigger}`,
        trigger,
        assignedTo: orgA.root,
        dueAt: at(5),
      });

      const closed = await inOrg(orgA, () =>
        store.completeOpenTasks(credentialId, 'password', NOW),
      );

      expect(closed).toBe(1);
      expect(await stateOf(taskId)).toEqual({ status: 'done', completedAt: NOW });
    },
  );

  it('does not close an exposed-second-factor task with a new password', async () => {
    const { taskId, credentialId } = await seedTask(orgA, {
      label: 'totp-pw',
      trigger: 'totp_exported',
      assignedTo: orgA.root,
      dueAt: at(5),
    });

    const closed = await inOrg(orgA, () => store.completeOpenTasks(credentialId, 'password', NOW));

    expect(closed).toBe(0);
    expect((await stateOf(taskId)).status).toBe('pending');
  });

  it('closes only the exposed-second-factor task when a new second factor is confirmed', async () => {
    const credentialId = await insertId(
      `insert into credentials (organization_id, account_id, label, kind, created_by)
       values ($1, $2, 'both', 'password_totp', $3) returning id`,
      [orgA.id, orgA.accountId, orgA.root],
    );
    const insertTask = (trigger: string) =>
      insertId(
        `insert into rotation_tasks (organization_id, credential_id, trigger, assigned_to, priority, due_at)
         values ($1, $2, $3, $4, 'normal', $5) returning id`,
        [orgA.id, credentialId, trigger, orgA.root, at(5)],
      );
    const passwordTask = await insertTask('user_deactivated');
    const totpTask = await insertTask('totp_exported');

    const closed = await inOrg(orgA, () =>
      store.completeOpenTasks(credentialId, 'second_factor', NOW),
    );

    expect(closed).toBe(1);
    expect((await stateOf(totpTask)).status).toBe('done');
    expect((await stateOf(passwordTask)).status).toBe('pending');
  });

  it('does not close a baja task when only a second factor is confirmed: the seed never left the vault', async () => {
    const { taskId, credentialId } = await seedTask(orgA, {
      label: 'both-baja',
      trigger: 'user_deactivated',
      assignedTo: orgA.root,
      dueAt: at(5),
      kind: 'password_totp',
    });

    const closed = await inOrg(orgA, () =>
      store.completeOpenTasks(credentialId, 'second_factor', NOW),
    );

    expect(closed).toBe(0);
    expect((await stateOf(taskId)).status).toBe('pending');
  });

  it('closes an in-progress task too, not only a pending one', async () => {
    const { taskId, credentialId } = await seedTask(orgA, {
      label: 'running-close',
      trigger: 'manual',
      assignedTo: orgA.root,
      status: 'in_progress',
      dueAt: at(5),
    });

    const closed = await inOrg(orgA, () => store.completeOpenTasks(credentialId, 'password', NOW));

    expect(closed).toBe(1);
    expect((await stateOf(taskId)).status).toBe('done');
  });

  it('counts the open tasks a new secret would close, without closing any', async () => {
    const { taskId, credentialId } = await seedTask(orgA, {
      label: 'counted',
      trigger: 'user_deactivated',
      assignedTo: orgA.root,
      dueAt: at(5),
    });

    const forPassword = await inOrg(orgA, () => store.countOpenTasks(credentialId, 'password'));
    const forSecondFactor = await inOrg(orgA, () =>
      store.countOpenTasks(credentialId, 'second_factor'),
    );
    const fromOtherOrganization = await inOrg(orgB, () =>
      store.countOpenTasks(credentialId, 'password'),
    );

    expect([forPassword, forSecondFactor, fromOtherOrganization]).toEqual([1, 0, 0]);
    expect((await stateOf(taskId)).status).toBe('pending');
  });

  it('does not touch tasks that are already done or cancelled', async () => {
    const done = await seedTask(orgA, {
      label: 'already-done',
      trigger: 'manual',
      assignedTo: orgA.root,
      status: 'done',
      dueAt: at(-8),
      completedAt: at(-7),
    });
    const cancelled = await seedTask(orgA, {
      label: 'already-cancelled',
      trigger: 'manual',
      assignedTo: orgA.root,
      status: 'cancelled',
      dueAt: at(-8),
    });

    await inOrg(orgA, () => store.completeOpenTasks(done.credentialId, 'password', NOW));
    await inOrg(orgA, () => store.completeOpenTasks(cancelled.credentialId, 'password', NOW));

    expect(await stateOf(done.taskId)).toEqual({ status: 'done', completedAt: at(-7) });
    expect((await stateOf(cancelled.taskId)).status).toBe('cancelled');
  });

  it('does not touch the tasks of a credential of another organization', async () => {
    const { taskId, credentialId } = await seedTask(orgB, {
      label: 'b-protected',
      trigger: 'manual',
      assignedTo: orgB.root,
      dueAt: at(5),
    });

    // Con el contexto de la organización A no se puede cerrar la tarea de la B, aunque se conozca el id.
    const closed = await inOrg(orgA, () => store.completeOpenTasks(credentialId, 'password', NOW));

    expect(closed).toBe(0);
    expect((await stateOf(taskId)).status).toBe('pending');
  });
});
