/**
 * Puertos del vigilante de señales de operación (COD-7, docs/business/governance.md §5). Todos operan sobre la
 * organización en curso (la transacción ya trae `app.org_id`), salvo la sonda del reloj, que es de la plataforma. Solo
 * cuentan filas: no leen ni devuelven contenido de la auditoría ni de las tareas.
 */

/** Lista cerrada de señales que este vigilante puede convertir en una alerta para la Raíz. */
export type OperationalSignalCode =
  | 'login_failures_spike'
  | 'denials_spike'
  | 'clock_skew'
  | 'rotations_overdue'
  | 'audit_chain_broken';

export interface OperationalSignalReader {
  /** Ingresos fallidos (`auth.login_failed`) desde un instante. */
  countFailedLoginsSince(since: Date): Promise<number>;
  /**
   * Acciones negadas por falta de permiso desde un instante. Suma lo que la auditoría agrupó (una fila puede
   * representar varias negaciones, `suppressedCount`), para que el pico se mida en negaciones y no en filas.
   */
  countDenialsSince(since: Date): Promise<number>;
  /** Tareas de rotación sin cerrar (`pending` o `in_progress`) cuyo plazo ya pasó. */
  countOverdueRotationTasks(now: Date): Promise<number>;
}

/** Hora de la base de datos, para comparar con la del proceso. No depende de ninguna organización. */
export interface DatabaseClockProbe {
  databaseNow(): Promise<Date>;
}

/** Evita repetir el aviso: pregunta si ya se encoló una alerta de esa señal desde un instante dado. */
export interface OperationalAlertHistory {
  hasAlertSince(code: OperationalSignalCode, since: Date): Promise<boolean>;
}

/** Encola la alerta para la Raíz de la organización en curso. */
export interface OperationalAlerter {
  alert(code: OperationalSignalCode, occurredAt: Date): Promise<void>;
}

/** Lista cerrada de eventos críticos (governance §1.5) que avisan a la Raíz en tiempo casi real. */
export type CriticalEventCode =
  | 'emergency_access_granted'
  | 'totp_exported'
  | 'root_transfer'
  | 'emergency_code_used'
  | 'reveal_limit_exceeded';

/** Un evento crítico ya ocurrido: solo su id opaco, qué es y cuándo. Nunca el actor, el objetivo ni los metadatos. */
export interface CriticalAuditEvent {
  readonly auditEventId: string;
  readonly code: CriticalEventCode;
  readonly occurredAt: Date;
}

export interface CriticalEventReader {
  /** Eventos críticos exitosos de la organización en curso desde un instante, del más viejo al más nuevo. */
  listCriticalEventsSince(since: Date): Promise<readonly CriticalAuditEvent[]>;
}

export interface CriticalEventAlertHistory {
  /** Si ya se encoló un aviso para ese evento de auditoría. */
  hasAlertForAuditEvent(auditEventId: string): Promise<boolean>;
}

export interface CriticalEventAlerter {
  alert(event: CriticalAuditEvent): Promise<void>;
}
