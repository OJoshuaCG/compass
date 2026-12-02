/**
 * Cola de avisos de seguridad sobre la bandeja de salida (outbox, ADR 0035).
 *
 * Invariante de seguridad: el evento se inserta en la transacción EN CURSO y la organización sale del ajuste
 * `app.org_id` de esa transacción, nunca de un parámetro. El contenido es solo el código de una lista cerrada, la
 * hora y el id opaco del evento de auditoría.
 */
import type { TransactionProvider } from '../../organization/index.js';
import type { SecurityAlertQueue } from '../application/ports/security-alert-queue.js';
import { INFRASTRUCTURE_ALERT_AGGREGATE } from '../domain/infrastructure-alert.js';
import { serializeInfrastructureAlert } from '../domain/infrastructure-alert.js';
import type { InfrastructureAlertPayload } from '../domain/infrastructure-alert.js';
import { SECURITY_ALERT_EVENT_TYPE } from '../domain/security-alert.js';

export class PgSecurityAlertQueue implements SecurityAlertQueue {
  constructor(private readonly transactions: TransactionProvider) {}

  async enqueue(alert: InfrastructureAlertPayload): Promise<void> {
    await this.transactions.current().query(
      `insert into outbox_events (organization_id, aggregate, type, payload)
       values (nullif(current_setting('app.org_id', true), '')::uuid, $1, $2, $3::jsonb)`,
      [
        INFRASTRUCTURE_ALERT_AGGREGATE,
        SECURITY_ALERT_EVENT_TYPE,
        JSON.stringify(serializeInfrastructureAlert(alert)),
      ],
    );
  }
}
