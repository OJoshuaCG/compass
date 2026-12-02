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
