import type { Clock, IdGenerator, OrganizationId } from '../../../shared/kernel/index.js';
import type { TenantScope } from '../../organization/index.js';
import { describeFailure } from './purge-expired-ephemeral.js';
import type {
  CriticalEventAlertHistory,
  CriticalEventAlerter,
  CriticalEventReader,
} from './ports/operational-signal-ports.js';
import type { OrganizationLister } from './ports/purge-ports.js';

const MILLISECONDS_PER_HOUR = 60 * 60 * 1000;

/**
 * Hasta dónde mira hacia atrás cada pasada. Es mayor que el periodo del cron (5 minutos) para que unas pasadas
 * perdidas no pierdan eventos (no cubre un vigilante parado más de una hora); el aviso por evento no se repite porque se consulta el historial por id.
 */
export const CRITICAL_EVENT_LOOKBACK_MS = MILLISECONDS_PER_HOUR;

export interface CriticalEventAlertSummary {
  readonly organizations: number;
  readonly alertsEnqueued: number;
  readonly failedOrganizations: readonly { organizationId: OrganizationId; reason: string }[];
}

interface Dependencies {
  readonly organizations: OrganizationLister;
  readonly reader: CriticalEventReader;
  readonly history: CriticalEventAlertHistory;
  readonly alerter: CriticalEventAlerter;
  readonly scope: TenantScope;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/**
 * Avisa a la Raíz, por los canales que eligió, de cada evento crítico de governance §1.5 (GO-6) que la auditoría
 * registró: acceso de emergencia, exportación de un segundo factor, transferencia de la Raíz, uso de códigos de
 * emergencia y exceso de revelaciones. Lee la auditoría en lugar de que cada caso de uso encole su aviso: así
 * ninguna ruta nueva puede olvidarlo y no se toca el código que revela secretos. A cambio el aviso llega con el
 * retraso del cron (minutos), no dentro de la transacción del evento.
 *
 * Un aviso por evento: se omite el que ya tiene aviso en el outbox. Solo lee id, acción y hora.
 */
export class AlertCriticalEvents {
  constructor(private readonly deps: Dependencies) {}

  async execute(): Promise<CriticalEventAlertSummary> {
    const organizationIds = await this.deps.organizations.listIds();
    const failedOrganizations: { organizationId: OrganizationId; reason: string }[] = [];
    let alertsEnqueued = 0;
    for (const organizationId of organizationIds) {
      try {
        alertsEnqueued += await this.alertOrganization(organizationId);
      } catch (error) {
        // Una organización con problemas no debe impedir avisar a las demás.
        failedOrganizations.push({ organizationId, reason: describeFailure(error) });
      }
    }
    return { organizations: organizationIds.length, alertsEnqueued, failedOrganizations };
  }

  private alertOrganization(organizationId: OrganizationId): Promise<number> {
    // Una sola transacción: leer, consultar el historial y encolar se confirman o se revierten juntos.
    return this.deps.scope.runAs(
      { organizationId, actorId: null, requestId: this.deps.ids.next() },
      async () => {
        const since = new Date(this.deps.clock.now().getTime() - CRITICAL_EVENT_LOOKBACK_MS);
        const events = await this.deps.reader.listCriticalEventsSince(since);
        let enqueued = 0;
        for (const event of events) {
          if (await this.deps.history.hasAlertForAuditEvent(event.auditEventId)) continue;
          await this.deps.alerter.alert(event);
          enqueued += 1;
        }
        return enqueued;
      },
    );
  }
}
