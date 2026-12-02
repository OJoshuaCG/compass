/**
 * Aviso de seguridad para los destinatarios de Telegram (COD-25, ADR 0047) tal como viaja por el outbox
 * (ADR 0035). Tiene el mismo contenido que la alerta de infraestructura (código de la lista cerrada, hora e id
 * opaco del evento de auditoría) y el mismo texto fijo por código: nada del evento llega al chat.
 */

/** `type` del evento en `outbox_events` para los destinatarios; el de la Raíz es `integration.infra_alert`. */
export const SECURITY_ALERT_EVENT_TYPE = 'integration.security_alert';

/** Clave base del acuse de entrega: el reintento solo reenvía a quien faltó. */
export const SECURITY_ALERT_HANDLER_KEY = 'integration.security-alert';

export function securityAlertTelegramKey(userId: string): string {
  return `${SECURITY_ALERT_HANDLER_KEY}:telegram:${userId}`;
}

/** Encabezado del mensaje, en ambos idiomas del producto. */
export const SECURITY_ALERT_HEADING = '[Compass] Seguridad / Security';
