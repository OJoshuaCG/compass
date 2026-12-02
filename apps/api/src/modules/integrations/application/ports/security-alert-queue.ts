import type { InfrastructureAlertPayload } from '../../domain/infrastructure-alert.js';

/**
 * Cola de avisos de seguridad para los destinatarios de Telegram (outbox, ADR 0035). Quien detecta el evento
 * crítico encola el código, la hora y el id del evento de auditoría; `NotifySecurityAlert` lo entrega.
 */
export interface SecurityAlertQueue {
  enqueue(alert: InfrastructureAlertPayload): Promise<void>;
}
