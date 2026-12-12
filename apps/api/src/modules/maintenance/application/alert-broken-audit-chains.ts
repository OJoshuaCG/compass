import type { Clock, IdGenerator, OrganizationId } from '../../../shared/kernel/index.js';
import type { TenantScope } from '../../organization/index.js';
import { ALERT_REPEAT_INTERVAL_MS } from './check-operational-signals.js';
import { describeFailure } from './purge-expired-ephemeral.js';
import type {
  OperationalAlertHistory,
  OperationalAlerter,
} from './ports/operational-signal-ports.js';

export interface BrokenChainAlertSummary {
  readonly alertsEnqueued: number;
  readonly failedOrganizations: readonly { organizationId: OrganizationId; reason: string }[];
}

interface Dependencies {
  readonly history: OperationalAlertHistory;
  readonly alerter: OperationalAlerter;
  readonly scope: TenantScope;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/**
 * Avisa a la Raíz de cada organización cuya cadena de auditoría resultó rota en la verificación diaria (señal
 * crítica de governance §5). Recibe solo los identificadores de las organizaciones: no ve hashes ni contenido. A lo
 * sumo un aviso por organización y día, aunque la verificación se repita y la cadena siga rota.
 */
export class AlertBrokenAuditChains {
  constructor(private readonly deps: Dependencies) {}

  async execute(
    brokenOrganizationIds: readonly OrganizationId[],
  ): Promise<BrokenChainAlertSummary> {
    const failedOrganizations: { organizationId: OrganizationId; reason: string }[] = [];
    let alertsEnqueued = 0;
    for (const organizationId of brokenOrganizationIds) {
      try {
        const enqueued = await this.alertOrganization(organizationId);
        if (enqueued) alertsEnqueued += 1;
      } catch (error) {
        // Que una organización no se pueda avisar no debe impedir avisar a las demás.
        failedOrganizations.push({ organizationId, reason: describeFailure(error) });
      }
    }
    return { alertsEnqueued, failedOrganizations };
  }

  private alertOrganization(organizationId: OrganizationId): Promise<boolean> {
    return this.deps.scope.runAs(
      { organizationId, actorId: null, requestId: this.deps.ids.next() },
      async () => {
        const now = this.deps.clock.now();
        const repeatSince = new Date(now.getTime() - ALERT_REPEAT_INTERVAL_MS.audit_chain_broken);
        if (await this.deps.history.hasAlertSince('audit_chain_broken', repeatSince)) return false;
        await this.deps.alerter.alert('audit_chain_broken', now);
        return true;
      },
    );
  }
}
