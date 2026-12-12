/**
 * SENSIBLE (ruta protegida: auditoría y alertas). Esta prueba la debe revisar una persona.
 * Aviso de eventos críticos (governance §1.5) contra PostgreSQL real: solo las acciones críticas exitosas generan
 * aviso, cada organización avisa con lo suyo, el aviso lleva código, hora e id opaco del evento, y una segunda
 * pasada no repite.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  CriticalEventAlertQueue,
  PgInfrastructureAlertHistory,
  PgInfrastructureAlertQueue,
  PgSecurityAlertQueue,
} from '../src/modules/integrations/index.js';
import {
  AlertCriticalEvents,
  PgCriticalEventReader,
  PgOrganizationLister,
} from '../src/modules/maintenance/index.js';
import { PgTenantScope, PgUnitOfWork } from '../src/modules/organization/index.js';
import { AsyncLocalRequestContext } from '../src/shared/infrastructure/async-local-request-context.js';
import { UuidV7Generator } from '../src/shared/infrastructure/uuid-v7-generator.js';
import { createTestDatabase } from './support/database.js';
import type { TestDatabase } from './support/database.js';

/** Tiempo que se deja a la corrida intentando pasar el candado antes de comprobar que sigue esperando. */
const LOCK_WAIT_MS = 500;

let db: TestDatabase;
let orgA: string;
let orgB: string;
let uow: PgUnitOfWork;
const requestContext = new AsyncLocalRequestContext();

function alerter(): AlertCriticalEvents {
  const queue = new CriticalEventAlertQueue(
    new PgInfrastructureAlertQueue(uow),
    new PgSecurityAlertQueue(uow),
  );
  const history = new PgInfrastructureAlertHistory(uow);
  return new AlertCriticalEvents({
    organizations: new PgOrganizationLister(db.appPool),
    reader: new PgCriticalEventReader(uow),
    history: { hasAlertForAuditEvent: (id) => history.hasAlertForAuditEvent(id) },
    alerter: {
      alert: (event) =>
        queue.enqueue({
          code: event.code,
          occurredAt: event.occurredAt,
          auditEventId: event.auditEventId,
        }),
    },
    scope: new PgTenantScope(requestContext, uow),
    ids: new UuidV7Generator(),
    clock: { now: () => new Date() },
  });
}

async function addAuditEvent(
  organizationId: string,
  action: string,
  outcome: 'success' | 'denied' = 'success',
): Promise<string> {
  const result = await db.admin.query<{ id: string }>(
    `insert into audit_events (organization_id, action, outcome, metadata)
     values ($1, $2, $3, '{"reason":"secreto-que-no-debe-salir"}'::jsonb) returning id`,
    [organizationId, action, outcome],
  );
  return String(result.rows[0]?.id);
}

async function securityAlertsOf(organizationId: string): Promise<Record<string, unknown>[]> {
  const result = await db.admin.query<{ payload: Record<string, unknown> }>(
    `select payload from outbox_events
      where organization_id = $1 and type = 'integration.security_alert' order by created_at`,
    [organizationId],
  );
  return result.rows.map((row) => row.payload);
}

async function alertsOf(organizationId: string): Promise<Record<string, unknown>[]> {
  const result = await db.admin.query<{ payload: Record<string, unknown> }>(
    `select payload from outbox_events
      where organization_id = $1 and type = 'integration.infra_alert' order by created_at`,
    [organizationId],
  );
  return result.rows.map((row) => row.payload);
}

beforeAll(async () => {
  db = await createTestDatabase(inject('adminUrl'));
  orgA = await db.seedOrganization('critical-a');
  orgB = await db.seedOrganization('critical-b');
  uow = new PgUnitOfWork(db.appPool, requestContext, db.independentPool);
});

afterAll(async () => {
  await db.close();
});

describe('avisos de eventos críticos contra la base real', () => {
  it('avisa solo de las acciones críticas exitosas, en la organización que las vivió', async () => {
    const emergencyId = await addAuditEvent(orgA, 'share.emergency_granted');
    await addAuditEvent(orgA, 'share.emergency_granted', 'denied');
    await addAuditEvent(orgA, 'credential.revealed');
    const exportId = await addAuditEvent(orgB, 'credential.totp_exported');

    const summary = await alerter().execute();

    expect(summary.failedOrganizations).toEqual([]);
    expect(summary.alertsEnqueued).toBe(2);
    const alertsA = await alertsOf(orgA);
    expect(alertsA).toHaveLength(1);
    expect(alertsA[0]).toMatchObject({
      code: 'emergency_access_granted',
      auditEventId: emergencyId,
    });
    expect(Object.keys(alertsA[0] ?? {}).sort()).toEqual(['auditEventId', 'code', 'occurredAt']);
    expect(JSON.stringify(alertsA)).not.toContain('secreto-que-no-debe-salir');
    // El mismo evento crítico avisa también a los destinatarios de seguridad, con el mismo contenido.
    expect(await securityAlertsOf(orgA)).toEqual(alertsA);
    const alertsB = await alertsOf(orgB);
    expect(alertsB).toMatchObject([{ code: 'totp_exported', auditEventId: exportId }]);
  });

  it('una segunda pasada no repite el aviso y sí avisa del evento nuevo', async () => {
    await addAuditEvent(orgA, 'auth.emergency_code_used');

    const summary = await alerter().execute();

    expect(summary.alertsEnqueued).toBe(1);
    expect((await alertsOf(orgA)).map((payload) => payload['code'])).toEqual([
      'emergency_access_granted',
      'emergency_code_used',
    ]);
    expect(await alertsOf(orgB)).toHaveLength(1);
  });

  it('cada acción crítica se traduce a su código', async () => {
    const organizationId = await db.seedOrganization('critical-map');
    await addAuditEvent(organizationId, 'root_transfer.requested');
    await addAuditEvent(organizationId, 'root_transfer.completed');
    // La API registra el exceso de revelaciones como negación: es la forma real del evento.
    await addAuditEvent(organizationId, 'credential.reveal_limit_exceeded', 'denied');
    await addAuditEvent(organizationId, 'root_transfer.accepted');

    await alerter().execute();

    expect((await alertsOf(organizationId)).map((payload) => payload['code']).sort()).toEqual([
      'reveal_limit_exceeded',
      'root_transfer',
      'root_transfer',
    ]);
  });

  it('el exceso de revelaciones solo avisa con el resultado real (negado)', async () => {
    const organizationId = await db.seedOrganization('critical-limit');
    await addAuditEvent(organizationId, 'credential.reveal_limit_exceeded', 'success');

    await alerter().execute();

    expect(await alertsOf(organizationId)).toEqual([]);
  });

  // SENSIBLE (revisión humana): dos corridas solapadas del vigilante no duplican el aviso a la Raíz. Se prueba de
  // forma determinista: otra transacción sostiene el candado de la organización y la corrida debe esperarla.
  it('una corrida espera el candado de la organización antes de leer y avisar', async () => {
    const organizationId = await db.seedOrganization('critical-race');
    await addAuditEvent(organizationId, 'auth.emergency_code_used');
    await db.admin.query('begin');
    await db.admin.query(
      `select pg_advisory_xact_lock(hashtext('critical-event-alerts:' || $1::text))`,
      [organizationId],
    );
    let finished = false;
    const run = alerter()
      .execute()
      .then(() => {
        finished = true;
      });

    await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_MS));
    const finishedWhileLocked = finished;
    await db.admin.query('commit');
    await run;

    expect(finishedWhileLocked).toBe(false);
    expect(await alertsOf(organizationId)).toHaveLength(1);
  });
});
