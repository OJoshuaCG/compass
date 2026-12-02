/**
 * Alerta de infraestructura para la Raíz (ADR 0047) tal como viaja por el outbox (ADR 0035).
 *
 * El contenido (`payload`) lleva SOLO un código de una lista cerrada y la hora. El texto que sale por
 * Telegram se arma aquí con plantillas fijas: ningún dato del evento (mensajes de error, rutas, hosts,
 * nombres de personas) llega al chat, porque un chat de Telegram es un canal externo a la plataforma.
 */

/** `type` del evento en `outbox_events`; lo escribe quien detecta el problema y lo consume el notificador. */
export const INFRASTRUCTURE_ALERT_EVENT_TYPE = 'integration.infra_alert';

/**
 * Clave del acuse de entrega por destino (tabla de acuses del outbox): el reintento de un evento solo reenvía
 * a los destinos que faltaron, así una falla del correo no repite el aviso por Telegram ni al revés.
 */
export const INFRASTRUCTURE_ALERT_HANDLER_KEY = 'integration.infra-alert';

export function infrastructureAlertTelegramKey(): string {
  return `${INFRASTRUCTURE_ALERT_HANDLER_KEY}:telegram`;
}

export function infrastructureAlertEmailKey(recipientId: string): string {
  return `${INFRASTRUCTURE_ALERT_HANDLER_KEY}:email:${recipientId}`;
}

/** Agregado del evento en `outbox_events`. */
export const INFRASTRUCTURE_ALERT_AGGREGATE = 'integration';

/** Lista cerrada de alertas. Agregar un código nuevo exige agregar su texto en ambos idiomas. */
export const INFRASTRUCTURE_ALERT_CODES = [
  'service_unhealthy',
  'job_failed',
  'events_quarantined',
  // Señales de operación (COD-7, governance §5): las vigila `check-operational-signals` y `verify-audit-chain`.
  'audit_chain_broken',
  'login_failures_spike',
  'denials_spike',
  'clock_skew',
  'rotations_overdue',
  // Eventos críticos en tiempo real (governance §1.5): los detecta `alert-critical-events` leyendo la auditoría.
  'emergency_access_granted',
  'totp_exported',
  'root_transfer',
  'emergency_code_used',
  'reveal_limit_exceeded',
] as const;

export type InfrastructureAlertCode = (typeof INFRASTRUCTURE_ALERT_CODES)[number];

export interface InfrastructureAlertPayload {
  readonly code: InfrastructureAlertCode;
  readonly occurredAt: Date;
  /**
   * Id del evento de auditoría que originó el aviso (solo eventos críticos). Es un identificador opaco: sirve
   * para no avisar dos veces del mismo evento y nunca se envía al correo ni a Telegram.
   */
  readonly auditEventId?: string;
}

/** Texto por código, en es-MX y en-US: la Raíz puede leer cualquiera de los dos idiomas del producto. */
const ALERT_TEXT: Readonly<Record<InfrastructureAlertCode, { esMx: string; enUs: string }>> = {
  service_unhealthy: {
    esMx: 'Un servicio de la plataforma no está respondiendo con normalidad.',
    enUs: 'A platform service is not responding normally.',
  },
  job_failed: {
    esMx: 'Una tarea programada de la plataforma falló y requiere atención.',
    enUs: 'A scheduled platform job failed and needs attention.',
  },
  events_quarantined: {
    esMx: 'Hay eventos internos en cuarentena que requieren revisión.',
    enUs: 'Some internal events are quarantined and need review.',
  },
  audit_chain_broken: {
    esMx: 'Se detectó una ruptura en la cadena de auditoría. Revisa de inmediato la integridad de la bitácora.',
    enUs: 'A break in the audit chain was detected. Check the integrity of the audit log right away.',
  },
  login_failures_spike: {
    esMx: 'Hay un pico de intentos de inicio de sesión fallidos.',
    enUs: 'There is a spike in failed sign-in attempts.',
  },
  denials_spike: {
    esMx: 'Hay un pico de acciones negadas por falta de permiso.',
    enUs: 'There is a spike in actions denied for lack of permission.',
  },
  clock_skew: {
    esMx: 'El reloj del servidor se desfasó más de 2 segundos respecto al de la base de datos.',
    enUs: 'The server clock drifted more than 2 seconds from the database clock.',
  },
  rotations_overdue: {
    esMx: 'Hay tareas de rotación de credenciales vencidas sin cerrar.',
    enUs: 'There are overdue credential rotation tasks that are still open.',
  },
  emergency_access_granted: {
    esMx: 'Alguien se concedió acceso de emergencia a una cuenta. Revisa la auditoría.',
    enUs: 'Someone granted themselves emergency access to an account. Review the audit log.',
  },
  totp_exported: {
    esMx: 'Se exportó el secreto de un segundo factor guardado en la bóveda. Revisa la auditoría.',
    enUs: 'A second-factor secret stored in the vault was exported. Review the audit log.',
  },
  root_transfer: {
    esMx: 'Hubo un movimiento en la transferencia de la Raíz. Revisa la auditoría.',
    enUs: 'There was activity in the Root transfer. Review the audit log.',
  },
  emergency_code_used: {
    esMx: 'Se usó un código de emergencia de la Raíz. Revisa la auditoría de inmediato.',
    enUs: 'A Root emergency code was used. Review the audit log right away.',
  },
  reveal_limit_exceeded: {
    esMx: 'Una persona superó el límite de revelaciones por hora. Revisa la auditoría.',
    enUs: 'A person exceeded the hourly reveal limit. Review the audit log.',
  },
};

/** El contenido del evento no tiene la forma esperada: reintentar no lo arregla, va a cuarentena. */
export class InfrastructureAlertPayloadError extends Error {
  readonly code = 'INTEGRATIONS.ALERT_PAYLOAD_INVALID';
  readonly retryable = false;

  constructor() {
    // Sin el contenido en el mensaje: el payload nunca se registra.
    super('Infrastructure alert payload is invalid');
    this.name = 'InfrastructureAlertPayloadError';
  }
}

export type InfrastructureAlertDeliveryErrorCode =
  | 'INTEGRATIONS.ALERT_SECRET_UNAVAILABLE'
  | 'INTEGRATIONS.ALERT_CONFIG_INVALID'
  | 'INTEGRATIONS.ALERT_SEND_FAILED';

/** El aviso no pudo entregarse. `retryable = false` indica una configuración que una persona debe corregir. */
export class InfrastructureAlertDeliveryError extends Error {
  readonly code: InfrastructureAlertDeliveryErrorCode;
  readonly retryable: boolean;

  constructor(code: InfrastructureAlertDeliveryErrorCode, retryable: boolean) {
    // Ni el token, ni el chat, ni la respuesta de Telegram entran en el mensaje.
    super('Infrastructure alert could not be delivered');
    this.name = 'InfrastructureAlertDeliveryError';
    this.code = code;
    this.retryable = retryable;
  }
}

export function serializeInfrastructureAlert(
  alert: InfrastructureAlertPayload,
): Record<string, string> {
  const base = { code: alert.code, occurredAt: alert.occurredAt.toISOString() };
  return alert.auditEventId === undefined ? base : { ...base, auditEventId: alert.auditEventId };
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isAlertCode = (value: unknown): value is InfrastructureAlertCode =>
  typeof value === 'string' && (INFRASTRUCTURE_ALERT_CODES as readonly string[]).includes(value);

/** Valida el contenido que llega del outbox (es `unknown`: viene de una columna jsonb). */
export function parseInfrastructureAlertPayload(payload: unknown): InfrastructureAlertPayload {
  if (!isPlainObject(payload)) throw new InfrastructureAlertPayloadError();
  const { code, occurredAt, auditEventId } = payload;
  if (!isAlertCode(code) || typeof occurredAt !== 'string') {
    throw new InfrastructureAlertPayloadError();
  }
  if (auditEventId !== undefined && typeof auditEventId !== 'string') {
    throw new InfrastructureAlertPayloadError();
  }
  const occurredAtDate = new Date(occurredAt);
  if (Number.isNaN(occurredAtDate.getTime())) throw new InfrastructureAlertPayloadError();
  return auditEventId === undefined
    ? { code, occurredAt: occurredAtDate }
    : { code, occurredAt: occurredAtDate, auditEventId };
}

/** Texto plano de la alerta: etiqueta fija, descripción en ambos idiomas y la hora en UTC. */
export function buildInfrastructureAlertText(
  alert: InfrastructureAlertPayload,
  heading = '[Compass] Infraestructura / Infrastructure',
): string {
  const text = ALERT_TEXT[alert.code];
  return [heading, text.esMx, text.enUs, `UTC: ${alert.occurredAt.toISOString()}`].join('\n');
}
