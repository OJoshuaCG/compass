import type { RotationTaskTrigger, RotationTaskView } from '@iam/contracts';

/**
 * Alcance de lo que se lee: toda la organización (Raíz y Administradores) o solo las tareas asignadas a una
 * persona. Lo decide el caso de uso, nunca la petición.
 */
export type RotationTaskScope =
  { readonly kind: 'organization' } | { readonly kind: 'assignee'; readonly userId: string };

export interface RotationTaskReadQuery {
  readonly scope: RotationTaskScope;
  readonly view: RotationTaskView;
  /** Instante contra el que se decide qué está vencido. */
  readonly now: Date;
  readonly limit: number;
  /** Cursor opaco que devolvió la página anterior; `null` pide la primera. */
  readonly cursor: string | null;
}

export interface RotationTaskRow {
  readonly id: string;
  readonly credentialId: string;
  readonly credentialLabel: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly trigger: RotationTaskTrigger;
  readonly triggeredById: string | null;
  readonly triggeredByName: string | null;
  readonly assignedToId: string;
  readonly assignedToName: string;
  readonly priority: 'low' | 'normal' | 'high';
  readonly status: 'pending' | 'in_progress' | 'done' | 'cancelled';
  readonly dueAt: Date;
  readonly completedAt: Date | null;
  readonly createdAt: Date;
}

export interface RotationTaskPage {
  readonly rows: readonly RotationTaskRow[];
  readonly nextCursor: string | null;
}

/** Lectura de las tareas de rotación. Corre en la transacción en curso, con la organización fijada por RLS. */
export interface RotationTaskReader {
  list(query: RotationTaskReadQuery): Promise<RotationTaskPage>;
}

/**
 * Qué nueva versión de secreto cierra qué tareas (governance §2.2: una tarea se cierra cuando se registra una
 * nueva versión del secreto). Una contraseña nueva cierra las tareas de contraseña; un segundo factor nuevo y
 * confirmado, las de segundo factor expuesto (`totp_exported`).
 */
export type RotationCompletion = 'password' | 'second_factor';

/**
 * Cierra las tareas abiertas de una credencial en la MISMA transacción que registra la nueva versión. No toca
 * secretos ni versiones: solo marca tareas.
 */
export interface RotationTaskCloser {
  /** Cuántas tareas abiertas cerraría `completeOpenTasks` con esa clase de versión nueva. No cambia nada. */
  countOpenTasks(credentialId: string, completion: RotationCompletion): Promise<number>;
  /** Devuelve cuántas tareas cerró. */
  completeOpenTasks(
    credentialId: string,
    completion: RotationCompletion,
    at: Date,
  ): Promise<number>;
}
