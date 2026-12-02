/**
 * Vigila las señales de operación que se pueden medir con la base de datos (COD-7, docs/business/governance.md §5):
 * picos de ingresos fallidos y de negaciones de autorización, desfase del reloj y tareas de rotación vencidas. Si
 * alguna está activa, encola la alerta correspondiente para la Raíz de la organización (a lo sumo una por señal y
 * organización dentro de su intervalo de repetición). Se programa desde el cron del anfitrión, por ejemplo cada
 * 5 minutos. En la misma pasada avisa a la Raíz de los eventos críticos de la auditoría (acceso de emergencia,
 * exportación de un segundo factor, transferencia de la Raíz, códigos de emergencia, exceso de revelaciones), un
 * aviso por evento. Usa el rol de la aplicación (`iam_app`): el aislamiento por filas sigue vigente. Imprime solo conteos;
 * sale con código 1 si alguna organización falló o si la base de datos no responde.
 */
import { Pool } from 'pg';
import { z } from 'zod';

import {
  CriticalEventAlertQueue,
  PgInfrastructureAlertHistory,
  PgInfrastructureAlertQueue,
  PgSecurityAlertQueue,
} from './modules/integrations/index.js';
import {
  AlertCriticalEvents,
  CheckOperationalSignals,
  PgCriticalEventReader,
  PgDatabaseClockProbe,
  PgOperationalSignalReader,
  PgOrganizationLister,
} from './modules/maintenance/index.js';
import { PgTenantScope, PgUnitOfWork } from './modules/organization/index.js';
import { AsyncLocalRequestContext } from './shared/infrastructure/async-local-request-context.js';
import { SystemClock } from './shared/infrastructure/system-clock.js';
import { UuidV7Generator } from './shared/infrastructure/uuid-v7-generator.js';

const inputSchema = z.object({ DATABASE_URL: z.string().min(1) });
const parsed = inputSchema.safeParse(process.env);
if (!parsed.success) {
  throw new Error('Missing or invalid environment: DATABASE_URL');
}

const pool = new Pool({ connectionString: parsed.data.DATABASE_URL, max: 2 });
const independentPool = new Pool({ connectionString: parsed.data.DATABASE_URL, max: 1 });
try {
  const requestContext = new AsyncLocalRequestContext();
  const uow = new PgUnitOfWork(pool, requestContext, independentPool);
  const alertQueue = new PgInfrastructureAlertQueue(uow);
  const alertHistory = new PgInfrastructureAlertHistory(uow);
  // Un evento crítico avisa a la Raíz y a los destinatarios de seguridad en la misma transacción.
  const criticalEventQueue = new CriticalEventAlertQueue(alertQueue, new PgSecurityAlertQueue(uow));
  const scope = new PgTenantScope(requestContext, uow);
  const organizations = new PgOrganizationLister(pool);
  const ids = new UuidV7Generator();
  const clock = new SystemClock();
  const summary = await new CheckOperationalSignals({
    organizations,
    reader: new PgOperationalSignalReader(uow),
    clockProbe: new PgDatabaseClockProbe(pool),
    history: { hasAlertSince: (code, since) => alertHistory.hasAlertSince(code, since) },
    alerter: { alert: (code, occurredAt) => alertQueue.enqueue({ code, occurredAt }) },
    scope,
    ids,
    clock,
  }).execute();
  const criticalSummary = await new AlertCriticalEvents({
    organizations,
    reader: new PgCriticalEventReader(uow),
    history: { hasAlertForAuditEvent: (id) => alertHistory.hasAlertForAuditEvent(id) },
    alerter: {
      alert: (event) =>
        criticalEventQueue.enqueue({
          code: event.code,
          occurredAt: event.occurredAt,
          auditEventId: event.auditEventId,
        }),
    },
    scope,
    ids,
    clock,
  }).execute();

  const active = Object.entries(summary.activeSignals)
    .map(([code, organizations]) => `${code}=${String(organizations)}`)
    .join(',');
  process.stdout.write(
    `Organizaciones: ${String(summary.organizations)}; señales activas: ${active === '' ? 'ninguna' : active}; desfase del reloj: ${String(summary.clockSkewMs)} ms; alertas encoladas: ${String(summary.alertsEnqueued)}; organizaciones con fallo: ${String(summary.failedOrganizations.length)}\n`,
  );
  process.stdout.write(
    `Eventos críticos avisados: ${String(criticalSummary.alertsEnqueued)}; organizaciones con fallo: ${String(criticalSummary.failedOrganizations.length)}\n`,
  );
  const failures = [...summary.failedOrganizations, ...criticalSummary.failedOrganizations];
  for (const failure of failures) {
    process.stderr.write(`Falló la organización ${failure.organizationId}: ${failure.reason}\n`);
  }
  if (failures.length > 0) process.exitCode = 1;
} finally {
  await pool.end();
  await independentPool.end();
}
