import type { Permission } from '@iam/contracts';

import type { Rank } from '../../../shared/kernel/index.js';

/**
 * Techo de rango de cada permiso: el rango máximo (número más alto) que puede tenerlo. Un
 * Operador (3) nunca recibe un permiso con techo 1. Fuente: plan, "Catálogo de permisos".
 */
export const PERMISSION_CEILING: Readonly<Record<Permission, Rank>> = {
  'org.settings': 0,
  'role.manage': 1,
  'platform.manage': 1,
  'vault.inventory.read': 1,
  'vault.emergency_access': 1,
  'audit.read_all': 1,
  'sso.clients.manage': 1,
  'user.invite': 2,
  'user.invite_link': 2,
  'user.update': 2,
  'user.change_rank': 1,
  'user.transfer': 2,
  'user.deactivate': 2,
  // Restablecer los factores de una persona que perdió todo (AU-13): techo 2, como dar de baja; el motor además
  // exige que la persona esté en el subárbol de quien actúa (su responsable o la Raíz), nunca la Raíz.
  'user.reset_factors': 2,
  'role.assign': 2,
  'group.create': 2,
  'group.manage_members': 2,
  'account.create': 3,
  'account.update': 3,
  'account.archive': 2,
  'credential.create': 3,
  'credential.update': 3,
  'credential.restore_version': 3,
  'credential.reveal_password': 3,
  'credential.use_totp': 3,
  'credential.export_totp': 2,
  // Paneles de salud de credenciales por grupo y por organización (solo números y conteos, nunca el secreto).
  // Techo 2: lo ven Raíz, Administrador y Líder, los mismos rangos que administran grupos.
  'credential.view_health': 2,
  'share.manage': 3,
  'access_request.approve': 2,
  'rotation.manage': 2,
  'audit.read_scope': 2,
  // Códigos entrantes (ADR 0045). Ver restablecimientos es solo de Raíz y Administrador (techo 1).
  'inbound.read_codes': 3,
  'inbound.configure': 2,
  'inbound.reveal_reset': 1,
  // Borrar un correo del buzón real. Techo 2 para que quien dio de alta la fuente (Líder) pueda; el caso de
  // uso exige además ser Administrador o superior, o quien registró la fuente.
  'inbound.delete_mail': 2,
  // Notificaciones por Telegram (ADR 0047). Infraestructura es solo de la Raíz; las de seguridad también
  // las gestiona el Administrador.
  'alerts.infra.manage': 0,
  'alerts.security.manage': 1,
};

export const rankAllows = (permission: Permission, rank: Rank): boolean =>
  rank <= PERMISSION_CEILING[permission];

/** Obligaciones que acompañan a una acción permitida (plan: "Motor de decisión"). */
export type Obligation = 'REAUTH' | 'WRITTEN_REASON' | 'CRITICAL_AUDIT';

export interface ActionPolicy {
  /** Exige haber verificado un factor en los últimos 5 minutos. */
  readonly reauth: boolean;
  /** Exige un motivo escrito. */
  readonly writtenReason: boolean;
  /** Se audita como evento crítico (notifica en tiempo real a la Raíz y a los gestores). */
  readonly criticalAudit: boolean;
}

const NONE: ActionPolicy = { reauth: false, writtenReason: false, criticalAudit: false };

/**
 * Acciones con reautenticación: revelar contraseña, exportar secreto 2FA, cambiar rango o roles,
 * acceso de emergencia, transferir la Raíz y gestionar SSO. Con motivo escrito: exportar
 * y acceso de emergencia. Los eventos críticos están listados en "Gobernanza > Auditoría".
 */
export const ACTION_POLICY: Readonly<Partial<Record<Permission, ActionPolicy>>> = {
  'org.settings': { reauth: true, writtenReason: false, criticalAudit: true },
  'platform.manage': { reauth: true, writtenReason: false, criticalAudit: true },
  'sso.clients.manage': { reauth: true, writtenReason: false, criticalAudit: false },
  'user.change_rank': { reauth: true, writtenReason: false, criticalAudit: false },
  // El enlace de invitación permite aceptarla en lugar del invitado: se entrega solo con reautenticación
  // reciente y cada entrega queda auditada (`user.invitation_link_revealed`).
  'user.invite_link': { reauth: true, writtenReason: false, criticalAudit: false },
  'role.assign': { reauth: true, writtenReason: false, criticalAudit: false },
  // Abre la cuenta de otra persona a un factor nuevo: mismo molde que exportar el 2FA.
  'user.reset_factors': { reauth: true, writtenReason: true, criticalAudit: true },
  'vault.emergency_access': { reauth: true, writtenReason: true, criticalAudit: true },
  // Sin motivo escrito (decisión del dueño): la reautenticación, el tope por hora y la auditoría bastan.
  'credential.reveal_password': { reauth: true, writtenReason: false, criticalAudit: false },
  'credential.export_totp': { reauth: true, writtenReason: true, criticalAudit: true },
  // Un restablecimiento (código o enlace) abre una cuenta ajena: mismo molde que exportar el 2FA.
  'inbound.reveal_reset': { reauth: true, writtenReason: true, criticalAudit: true },
  // Borrar correo es irreversible y destruye evidencia del buzón: reautenticación y auditoría crítica, sin
  // motivo escrito (no abre una cuenta ajena; el motivo solo se pide para ver el cuerpo del correo).
  'inbound.delete_mail': { reauth: true, writtenReason: false, criticalAudit: true },
  // Configurar a dónde salen los avisos y a quién cambia quién ve la actividad de la plataforma:
  // reautenticación reciente y auditoría crítica, como la configuración de la organización.
  'alerts.infra.manage': { reauth: true, writtenReason: false, criticalAudit: true },
  'alerts.security.manage': { reauth: true, writtenReason: false, criticalAudit: true },
};

export const policyFor = (permission: Permission): ActionPolicy =>
  ACTION_POLICY[permission] ?? NONE;

/** Ventana de reautenticación (plan: "Reautenticación (step-up)"). */
export const REAUTH_WINDOW_MS = 5 * 60 * 1000;
