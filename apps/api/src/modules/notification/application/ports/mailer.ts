export interface InvitationMessage {
  readonly to: string;
  /** Token en claro: solo viaja en el enlace del correo; en base de datos únicamente vive su hash. */
  readonly token: string;
  readonly expiresAt: Date;
  readonly locale: 'es-MX' | 'en-US';
}

export interface EmergencyAlertMessage {
  readonly to: string;
  readonly locale: 'es-MX' | 'en-US';
  readonly usedAt: Date;
}

/**
 * Cambios de seguridad de la propia cuenta que se avisan a la persona (TODO G5). `totp_removed` (baja del
 * factor de aplicación) y `new_device` (navegador nuevo) `factors_reset`, `emergency_access` y `access_request` salen por el outbox; los demás se envían después del _commit_ con mejor esfuerzo.
 */
export type SecurityNoticeKind =
  | 'recovery_code_used'
  | 'passkey_added'
  | 'passkey_removed'
  | 'totp_removed'
  | 'new_device'
  | 'factors_reset'
  | 'emergency_access'
  | 'access_request';

/**
 * Aviso a la persona de un cambio en sus propios factores. Dice qué pasó y cuándo; no incluye
 * dispositivo, dirección de red ni ningún secreto: si no lo hizo ella, solo necesita actuar.
 */
export interface SecurityNoticeMessage {
  readonly to: string;
  readonly locale: 'es-MX' | 'en-US';
  readonly kind: SecurityNoticeKind;
  readonly occurredAt: Date;
}

/**
 * Aviso a la Raíz de que una persona superó el tope de revelaciones de contraseñas (ADR 0031).
 * Dice quién, cuántas y cuándo; NO incluye el nombre de la credencial ni de la cuenta, ni el motivo
 * escrito, ni ningún secreto: la Raíz investiga en la auditoría, que sí está protegida por permisos.
 */
export interface RevealLimitAlertMessage {
  readonly to: string;
  readonly locale: 'es-MX' | 'en-US';
  /** Nombre visible de la persona; `null` si ya no se puede resolver (el aviso sale igual, sin nombre). */
  readonly actorDisplayName: string | null;
  readonly limitPerHour: number;
  /** Revelaciones contadas en la ventana; `null` en avisos antiguos que no traían el conteo. */
  readonly revealedInWindow: number | null;
  /** Largo de la ventana móvil en minutos; `null` en avisos antiguos. */
  readonly windowMinutes: number | null;
  readonly occurredAt: Date;
}

/**
 * Aviso a quien registró un segundo factor (TOTP) de que lleva más de 24 horas sin confirmarse. Solo dice
 * que hay un registro pendiente y desde cuándo: NO incluye el nombre de la cuenta ni de la credencial, ni
 * enlaces, ni la clave ni ningún código.
 */
export interface PendingTotpNoticeMessage {
  readonly to: string;
  readonly locale: 'es-MX' | 'en-US';
  /** Nombre visible de la destinataria; `null` si no se puede resolver (el aviso sale igual, sin saludo con nombre). */
  readonly recipientDisplayName: string | null;
  /** Momento en que se registró el segundo factor (UTC). */
  readonly registeredAt: Date;
}

/**
 * Aviso a la persona de que su rango cambió (sube o baja). Dice quién lo hizo, de qué rango a cuál y cuándo;
 * NO incluye el motivo (va a la auditoría), la lista de roles retirados ni enlaces.
 */
export interface RankChangeNoticeMessage {
  readonly to: string;
  /** Idioma de la persona afectada. */
  readonly locale: 'es-MX' | 'en-US';
  /** Nombre visible de quien hizo el cambio; `null` si ya no se puede resolver (el aviso sale igual, sin nombre). */
  readonly changedByDisplayName: string | null;
  readonly fromRank: 0 | 1 | 2 | 3;
  readonly toRank: 0 | 1 | 2 | 3;
  readonly changedAt: Date;
}

/**
 * Aviso a la Raíz de que alguien vio restablecimientos (códigos o enlaces) recibidos por una vista de códigos
 * entrantes (ADR 0045). Dice quién, cuántos y cuándo. NO incluye el motivo (va a la auditoría), el valor, la
 * dirección de la fuente, el nombre de la vista ni enlaces.
 */
export interface ResetRevealAlertMessage {
  readonly to: string;
  readonly locale: 'es-MX' | 'en-US';
  /** Nombre visible de la persona; `null` si ya no se puede resolver (el aviso sale igual, sin nombre). */
  readonly actorDisplayName: string | null;
  /** Restablecimientos revelados en esa petición (al menos uno). */
  readonly revealedCount: number;
  readonly occurredAt: Date;
}

/**
 * Alerta de infraestructura a una cuenta Raíz (ADR 0047; decisión del dueño del 2026-11-04: correo y/o
 * Telegram). Solo un código de una lista cerrada y la hora: ningún mensaje de error, ruta, host ni nombre.
 */
export interface InfrastructureAlertMessage {
  readonly to: string;
  readonly locale: 'es-MX' | 'en-US';
  readonly code:
    | 'service_unhealthy'
    | 'job_failed'
    | 'events_quarantined'
    | 'audit_chain_broken'
    | 'login_failures_spike'
    | 'denials_spike'
    | 'clock_skew'
    | 'rotations_overdue'
    | 'emergency_access_granted'
    | 'totp_exported'
    | 'root_transfer'
    | 'emergency_code_used'
    | 'reveal_limit_exceeded';
  readonly occurredAt: Date;
}

/**
 * Aviso de una baja (governance §2.4). `accounts_assigned`: a quien recibió cuentas fuera de su rama;
 * `accounts_unassigned`: a Administradores y Raíz cuando alguna cuenta quedó sin responsable; `report`: a quien
 * dio la baja. Solo nombre de quien se fue, conteos y hora: NUNCA nombres de cuentas ni de credenciales ni
 * enlaces; el detalle está en la auditoría, protegida por permisos.
 */
export interface OffboardingNoticeMessage {
  readonly to: string;
  readonly locale: 'es-MX' | 'en-US';
  readonly kind: 'accounts_assigned' | 'rotation_assigned' | 'accounts_unassigned' | 'report';
  /** Nombre visible de quien se fue; `null` si ya no se puede resolver (el aviso sale igual, sin nombre). */
  readonly leaverDisplayName: string | null;
  /** Cuentas asignadas (`accounts_assigned`), tareas de rotación (`rotation_assigned`) o cuentas sin responsable (`accounts_unassigned`). */
  readonly accountCount: number;
  /** Solo en el informe: cuentas reasignadas, sin responsable y tareas de rotación creadas. */
  readonly report: {
    readonly assignedAccountCount: number;
    readonly unassignedAccountCount: number;
    readonly rotationTaskCount: number;
  } | null;
  readonly occurredAt: Date;
}

/**
 * Aviso de la transferencia de la Raíz. Solo nombres visibles de las dos personas, el tipo de aviso y fechas:
 * nunca enlaces, códigos ni correos de terceros. `recipientRole` dice desde qué lado se redacta el texto.
 */
export interface RootTransferNoticeMessage {
  readonly to: string;
  readonly locale: 'es-MX' | 'en-US';
  readonly kind: 'requested' | 'accepted' | 'cancelled' | 'expired' | 'completed';
  readonly recipientRole: 'previous_root' | 'new_root' | 'administrator';
  /** Nombre visible de la Raíz que entrega el puesto; `null` si ya no se puede resolver. */
  readonly fromDisplayName: string | null;
  /** Nombre visible de quien lo recibe; `null` si ya no se puede resolver. */
  readonly toDisplayName: string | null;
  /** Solo en `cancelled`: la cancelación fue automática (la destinataria dejó de ser elegible). */
  readonly automatic: boolean;
  readonly occurredAt: Date;
  /** Cuándo terminará la espera de 72 horas (solo en `accepted`). */
  readonly executesAt: Date | null;
}

/** Correo saliente detrás de un puerto (SES en producción; el proveedor es intercambiable). */
export interface Mailer {
  sendInvitation(message: InvitationMessage): Promise<void>;
  /** Avisa a un Administrador de que se usó un código de emergencia de la Raíz (sin datos sensibles). */
  sendEmergencyAlert(message: EmergencyAlertMessage): Promise<void>;
  /** Avisa a la persona de un cambio de seguridad en su cuenta (código de recuperación, llaves de acceso). */
  sendSecurityNotice(message: SecurityNoticeMessage): Promise<void>;
  /** Avisa a la Raíz de que una persona alcanzó el tope de revelaciones por hora (sin secretos ni credenciales). */
  sendRevealLimitAlert(message: RevealLimitAlertMessage): Promise<void>;
  /** Avisa a la Raíz de que alguien vio restablecimientos de códigos entrantes (sin valores, motivos ni direcciones). */
  sendResetRevealAlert(message: ResetRevealAlertMessage): Promise<void>;
  /** Avisa a quien registró un segundo factor de que sigue sin confirmarse pasadas 24 horas (sin secretos ni nombres). */
  sendPendingTotpNotice(message: PendingTotpNoticeMessage): Promise<void>;
  /** Avisa a la persona de que su rango cambió, con el nombre de quien lo hizo (sin motivo, roles ni enlaces). */
  sendRankChangeNotice(message: RankChangeNoticeMessage): Promise<void>;
  /** Avisa de una baja a quien recibe cuentas, a Administradores y Raíz, o a quien la dio (solo conteos). */
  sendOffboardingNotice(message: OffboardingNoticeMessage): Promise<void>;
  /** Avisa de una transferencia de la Raíz a quien entrega, a quien recibe y a los Administradores. */
  sendRootTransferNotice(message: RootTransferNoticeMessage): Promise<void>;
  /** Avisa a la Raíz de una falla de la plataforma (solo un código fijo y la hora). */
  sendInfrastructureAlert(message: InfrastructureAlertMessage): Promise<void>;
}
