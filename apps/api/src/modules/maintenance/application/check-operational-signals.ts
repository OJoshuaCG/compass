import type { Clock, IdGenerator, OrganizationId } from '../../../shared/kernel/index.js';
import type { TenantScope } from '../../organization/index.js';
import { describeFailure } from './purge-expired-ephemeral.js';
import type { OrganizationLister } from './ports/purge-ports.js';
import type {
  DatabaseClockProbe,
  OperationalAlertHistory,
  OperationalAlerter,
  OperationalSignalCode,
  OperationalSignalReader,
} from './ports/operational-signal-ports.js';

const MILLISECONDS_PER_MINUTE = 60 * 1000;
const MILLISECONDS_PER_HOUR = 60 * MILLISECONDS_PER_MINUTE;

/** Ventana en la que se cuentan los ingresos fallidos y las negaciones. */
export const SPIKE_WINDOW_MS = 5 * MILLISECONDS_PER_MINUTE;
/** Más de esto en la ventana es un pico de ingresos fallidos por organización (decidido el 2026-12-01). */
export const LOGIN_FAILURES_SPIKE_THRESHOLD = 20;
/** Más de esto en la ventana es un pico de negaciones de autorización por organización (decidido el 2026-12-01). */
export const DENIALS_SPIKE_THRESHOLD = 30;
/** Un desfase mayor a esto entre el reloj del proceso y el de la base de datos se avisa (governance §5). */
export const CLOCK_SKEW_THRESHOLD_MS = 2000;

/**
 * Cada cuánto se vuelve a avisar mientras la señal siga activa. Un pico se repite más seguido que un problema que
 * tarda días en arreglarse: así el sondeo puede correr cada 5 minutos sin inundar el correo ni el chat.
 */
export const ALERT_REPEAT_INTERVAL_MS: Readonly<Record<OperationalSignalCode, number>> = {
  login_failures_spike: MILLISECONDS_PER_HOUR,
  denials_spike: MILLISECONDS_PER_HOUR,
  clock_skew: 6 * MILLISECONDS_PER_HOUR,
  rotations_overdue: 24 * MILLISECONDS_PER_HOUR,
  // Menor que el periodo del cron diario de `verify-audit-chain`: con 24 h exactas, la alerta del día anterior (que
  // se encola al final de la verificación) caería dentro de la ventana y silenciaría el aviso de hoy.
  audit_chain_broken: 20 * MILLISECONDS_PER_HOUR,
};

export interface OperationalSignalFailure {
  readonly organizationId: OrganizationId;
  /** Nombre del error y su código, nunca el mensaje, que puede traer datos. */
  readonly reason: string;
}

export interface OperationalSignalsSummary {
  readonly organizations: number;
  /** Alertas encoladas en esta pasada (las que ya tenían aviso reciente no cuentan). */
  readonly alertsEnqueued: number;
  /** Señales activas por código, aunque no se haya vuelto a avisar. */
  readonly activeSignals: Readonly<Partial<Record<OperationalSignalCode, number>>>;
  readonly clockSkewMs: number;
  readonly failedOrganizations: readonly OperationalSignalFailure[];
}

interface Dependencies {
  readonly organizations: OrganizationLister;
  readonly reader: OperationalSignalReader;
  readonly clockProbe: DatabaseClockProbe;
  readonly history: OperationalAlertHistory;
  readonly alerter: OperationalAlerter;
  readonly scope: TenantScope;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/**
 * Vigila, organización por organización y bajo el aislamiento por filas normal, las señales de operación de
 * governance §5 que se pueden medir con la base de datos: picos de ingresos fallidos y de negaciones, desfase del
 * reloj y tareas de rotación vencidas. Cuando una está activa encola la alerta para la Raíz, a lo sumo una por
 * señal y organización dentro de su intervalo de repetición. Solo cuenta filas.
 */
export class CheckOperationalSignals {
  constructor(private readonly deps: Dependencies) {}

  async execute(): Promise<OperationalSignalsSummary> {
    const organizationIds = await this.deps.organizations.listIds();
    const clockSkewMs = await this.measureClockSkew();
    const failedOrganizations: OperationalSignalFailure[] = [];
    const activeSignals: Partial<Record<OperationalSignalCode, number>> = {};
    let alertsEnqueued = 0;

    for (const organizationId of organizationIds) {
      try {
        const outcome = await this.checkOrganization(organizationId, clockSkewMs);
        alertsEnqueued += outcome.alertsEnqueued;
        for (const code of outcome.activeSignals)
          activeSignals[code] = (activeSignals[code] ?? 0) + 1;
      } catch (error) {
        // Una organización con problemas no debe impedir la revisión de las demás.
        failedOrganizations.push({ organizationId, reason: describeFailure(error) });
      }
    }

    return {
      organizations: organizationIds.length,
      alertsEnqueued,
      activeSignals,
      clockSkewMs,
      failedOrganizations,
    };
  }

  private async measureClockSkew(): Promise<number> {
    const databaseNow = await this.deps.clockProbe.databaseNow();
    return Math.abs(databaseNow.getTime() - this.deps.clock.now().getTime());
  }

  private checkOrganization(
    organizationId: OrganizationId,
    clockSkewMs: number,
  ): Promise<{ alertsEnqueued: number; activeSignals: readonly OperationalSignalCode[] }> {
    // Una sola transacción: contar, consultar el historial y encolar se confirman o se revierten juntos.
    return this.deps.scope.runAs(
      { organizationId, actorId: null, requestId: this.deps.ids.next() },
      async () => {
        const now = this.deps.clock.now();
        const windowStart = new Date(now.getTime() - SPIKE_WINDOW_MS);
        const { reader } = this.deps;

        const active: OperationalSignalCode[] = [];
        if ((await reader.countFailedLoginsSince(windowStart)) > LOGIN_FAILURES_SPIKE_THRESHOLD) {
          active.push('login_failures_spike');
        }
        if ((await reader.countDenialsSince(windowStart)) > DENIALS_SPIKE_THRESHOLD) {
          active.push('denials_spike');
        }
        if (clockSkewMs > CLOCK_SKEW_THRESHOLD_MS) active.push('clock_skew');
        if ((await reader.countOverdueRotationTasks(now)) > 0) active.push('rotations_overdue');

        let alertsEnqueued = 0;
        for (const code of active) {
          const repeatSince = new Date(now.getTime() - ALERT_REPEAT_INTERVAL_MS[code]);
          if (await this.deps.history.hasAlertSince(code, repeatSince)) continue;
          await this.deps.alerter.alert(code, now);
          alertsEnqueued += 1;
        }
        return { alertsEnqueued, activeSignals: active };
      },
    );
  }
}
