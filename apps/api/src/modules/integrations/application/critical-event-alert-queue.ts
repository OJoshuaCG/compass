import type { InfrastructureAlertPayload } from '../domain/infrastructure-alert.js';
import type { InfrastructureAlertQueue } from './ports/infrastructure-alert-queue.js';
import type { SecurityAlertQueue } from './ports/security-alert-queue.js';

/**
 * Un evento crítico avisa a dos públicos (governance §1.5): la Raíz, por los canales que eligió, y los
 * destinatarios de seguridad que vincularon su Telegram. Se encolan juntos, en la misma transacción, para que
 * ambos avisos existan o ninguno.
 */
export class CriticalEventAlertQueue implements InfrastructureAlertQueue {
  constructor(
    private readonly infrastructure: InfrastructureAlertQueue,
    private readonly security: SecurityAlertQueue,
  ) {}

  async enqueue(alert: InfrastructureAlertPayload): Promise<void> {
    await this.infrastructure.enqueue(alert);
    await this.security.enqueue(alert);
  }
}
