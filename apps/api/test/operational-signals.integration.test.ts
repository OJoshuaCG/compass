/**
 * SENSIBLE (ruta protegida: auditoría y alertas). Esta prueba la debe revisar una persona.
 * Vigilante de señales de operación (COD-7) contra PostgreSQL real: las consultas SQL cuentan lo que dicen, cada
 * organización se mide con lo suyo, las alertas llegan al outbox de la organización correcta con solo código y hora, y
 * no se repiten dentro de su intervalo.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  PgInfrastructureAlertHistory,
  PgInfrastructureAlertQueue,
} from '../src/modules/integrations/index.js';
import {
  AlertBrokenAuditChains,
  CheckOperationalSignals,
  PgDatabaseClockProbe,
  PgOperationalSignalReader,
  PgOrganizationLister,
} from '../src/modules/maintenance/index.js';
import { PgTenantScope, PgUnitOfWork } from '../src/modules/organization/index.js';
import { asOrganizationId } from '../src/shared/kernel/index.js';
import { AsyncLocalRequestContext } from '../src/shared/infrastructure/async-local-request-context.js';
import { UuidV7Generator } from '../src/shared/infrastructure/uuid-v7-generator.js';
import { createTestDatabase } from './support/database.js';
import type { TestDatabase } from './support/database.js';

let db: TestDatabase;
let orgA: string;
let orgB: string;
let uow: PgUnitOfWork;
/** Un solo contexto para la unidad de trabajo y los alcances: si no, la transacción no ve la organización. */
const requestContext = new AsyncLocalRequestContext();

const SECONDS = 1000;

function checker(clock: { now(): Date } = { now: () => new Date() }): CheckOperationalSignals {
  const alertQueue = new PgInfrastructureAlertQueue(uow);
  const alertHistory = new PgInfrastructureAlertHistory(uow);
  return new CheckOperationalSignals({
    organizations: new PgOrganizationLister(db.appPool),
    reader: new PgOperationalSignalReader(uow),
    clockProbe: new PgDatabaseClockProbe(db.appPool),
    history: { hasAlertSince: (code, since) => alertHistory.hasAlertSince(code, since) },
    alerter: { alert: (code, occurredAt) => alertQueue.enqueue({ code, occurredAt }) },
    scope: new PgTenantScope(requestContext, uow),
    ids: new UuidV7Generator(),
    clock,
  });
}

/** Alertas de infraestructura en el outbox de una organización, leídas como administrador. */
async function alertsOf(organizationId: string): Promise<{ code: string; keys: string[] }[]> {
  const result = await db.admin.query<{ payload: Record<string, unknown> }>(
    `select payload from outbox_events
      where organization_id = $1 and type = 'integration.infra_alert' order by created_at`,
    [organizationId],
  );
  return result.rows.map((row) => ({
    code: String(row.payload['code']),
    keys: Object.keys(row.payload).sort(),
  }));
}

async function addAuditEvents(
  organizationId: string,
  action: string,
  count: number,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await db.admin.query(
      `insert into audit_events (organization_id, action, outcome, metadata)
       values ($1, $2, 'denied', $3::jsonb)`,
      [organizationId, action, JSON.stringify(metadata)],
    );
  }
}

beforeAll(async () => {
  db = await createTestDatabase(inject('adminUrl'));
  orgA = await db.seedOrganization('signals-a');
  orgB = await db.seedOrganization('signals-b');
  uow = new PgUnitOfWork(db.appPool, requestContext, db.independentPool);
});

afterAll(async () => {
  await db.close();
});

describe('señales de operación contra la base real', () => {
  it('sin nada fuera de lo normal no encola ninguna alerta', async () => {
    const summary = await checker().execute();

    expect(summary.activeSignals).toEqual({});
    expect(await alertsOf(orgA)).toEqual([]);
    expect(await alertsOf(orgB)).toEqual([]);
  });

  it('un pico de ingresos fallidos en una organización alerta solo a esa, con solo código y hora', async () => {
    await addAuditEvents(orgA, 'auth.login_failed', 21);
    await addAuditEvents(orgB, 'auth.login_failed', 20);

    const summary = await checker().execute();

    expect(summary.failedOrganizations).toEqual([]);

    expect(await alertsOf(orgA)).toEqual([
      { code: 'login_failures_spike', keys: ['code', 'occurredAt'] },
    ]);
    expect(await alertsOf(orgB)).toEqual([]);
  });

  // SENSIBLE (revisión humana): la ventana y el filtro de acción se aplican en la consulta. El disparador de la
  // auditoría fija `created_at`, así que la ventana se prueba moviendo `since` más allá de las filas.
  it('los conteos respetan la ventana y no mezclan ingresos fallidos con negaciones', async () => {
    const reader = new PgOperationalSignalReader(uow);
    const past = new Date(Date.now() - 60 * 60 * 1000);
    const future = new Date(Date.now() + 60 * 1000);

    const counts = await new PgTenantScope(requestContext, uow).runAs(
      { organizationId: asOrganizationId(orgA), actorId: null, requestId: 'window-test' },
      async () => ({
        failedSince: await reader.countFailedLoginsSince(past),
        failedAfter: await reader.countFailedLoginsSince(future),
        denialsAfter: await reader.countDenialsSince(future),
        denialsSince: await reader.countDenialsSince(past),
      }),
    );

    expect(counts.failedSince).toBe(21);
    expect(counts.failedAfter).toBe(0);
    expect(counts.denialsAfter).toBe(0);
    expect(counts.denialsSince).toBe(0);
  });

  it('no repite el aviso dentro de su intervalo aunque la señal siga activa', async () => {
    const summary = await checker().execute();

    expect(summary.activeSignals).toEqual({ login_failures_spike: 1 });
    expect(summary.alertsEnqueued).toBe(0);
    expect(await alertsOf(orgA)).toHaveLength(1);
  });

  // SENSIBLE (revisión humana): una fila de auditoría puede agrupar varias negaciones; el pico se mide en negaciones.
  it('cuenta las negaciones agrupadas por la auditoría (suppressedCount), no solo las filas', async () => {
    await addAuditEvents(orgB, 'authz.denied', 2, { suppressedCount: 14 });
    await addAuditEvents(orgB, 'authz.denied', 1, { suppressedCount: 1 });
    // 15 + 15 + 2 = 32 negaciones en 3 filas: pasa de 30 aunque haya muy pocas filas.

    await checker().execute();

    expect(await alertsOf(orgB)).toEqual([{ code: 'denials_spike', keys: ['code', 'occurredAt'] }]);
  });

  it('las tareas de rotación vencidas y sin cerrar alertan; las hechas, canceladas o a tiempo no', async () => {
    // El administrador salta las llaves foráneas (solo esta sesión): aquí importa el conteo, no el resto del modelo.
    await db.admin.query('set session_replication_role = replica');
    const insertTask = (
      organizationId: string,
      status: string,
      dueAt: string,
      completed: boolean,
    ) =>
      db.admin.query(
        `insert into rotation_tasks (organization_id, credential_id, trigger, assigned_to, status, due_at, completed_at)
         values ($1, gen_random_uuid(), 'manual', gen_random_uuid(), $2, $3::timestamptz, ${completed ? 'now()' : 'null'})`,
        [organizationId, status, dueAt],
      );
    const past = new Date(Date.now() - 3600 * SECONDS).toISOString();
    const future = new Date(Date.now() + 3600 * SECONDS).toISOString();
    await insertTask(orgA, 'done', past, true);
    await insertTask(orgA, 'cancelled', past, false);
    await insertTask(orgA, 'pending', future, false);
    await insertTask(orgB, 'in_progress', past, false);
    await db.admin.query('set session_replication_role = origin');

    await checker().execute();

    expect((await alertsOf(orgA)).map((alert) => alert.code)).toEqual(['login_failures_spike']);
    expect((await alertsOf(orgB)).map((alert) => alert.code).sort()).toEqual([
      'denials_spike',
      'rotations_overdue',
    ]);
  });

  it('un desfase del reloj de más de 2 segundos alerta a cada organización una sola vez', async () => {
    const drifted = { now: () => new Date(Date.now() + 5 * SECONDS) };

    const first = await checker(drifted).execute();
    const second = await checker(drifted).execute();

    expect(first.clockSkewMs).toBeGreaterThan(2000);
    for (const organization of [orgA, orgB]) {
      const skews = (await alertsOf(organization)).filter((alert) => alert.code === 'clock_skew');
      expect(skews).toHaveLength(1);
    }
    expect(second.alertsEnqueued).toBe(0);
  });

  it('una cadena de auditoría rota alerta a la Raíz de esa organización, una vez al día', async () => {
    const alertQueue = new PgInfrastructureAlertQueue(uow);
    const alertHistory = new PgInfrastructureAlertHistory(uow);
    const build = () =>
      new AlertBrokenAuditChains({
        history: { hasAlertSince: (code, since) => alertHistory.hasAlertSince(code, since) },
        alerter: { alert: (code, occurredAt) => alertQueue.enqueue({ code, occurredAt }) },
        scope: new PgTenantScope(requestContext, uow),
        ids: new UuidV7Generator(),
        clock: { now: () => new Date() },
      });

    const first = await build().execute([asOrganizationId(orgA)]);
    const second = await build().execute([asOrganizationId(orgA)]);

    expect(first.alertsEnqueued).toBe(1);
    expect(second.alertsEnqueued).toBe(0);
    expect(
      (await alertsOf(orgA)).filter((alert) => alert.code === 'audit_chain_broken'),
    ).toHaveLength(1);
    expect(
      (await alertsOf(orgB)).filter((alert) => alert.code === 'audit_chain_broken'),
    ).toHaveLength(0);
  });
});
