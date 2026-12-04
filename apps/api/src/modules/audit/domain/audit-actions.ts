import { DomainError } from '../../../shared/kernel/index.js';
import type { AuditMetadata, AuditMetadataValue } from './audit-event.js';

/**
 * Lista blanca de campos de `metadata` por acción. Una acción sin entrada no admite metadatos:
 * es la barrera que impide que un secreto (ni siquiera parcial) llegue a la auditoría por descuido.
 * Para auditar un campo nuevo hay que registrarlo aquí, y eso se revisa como código protegido.
 */
export const AUDIT_METADATA_ALLOWLIST: Readonly<Record<string, readonly string[]>> = {
  // Solo números de versión y el motivo (`scheduled` | `incident`); nunca material de clave.
  'crypto.dek_rotated': ['fromVersion', 'toVersion', 'reason'],
  'user.invited': ['rank', 'roleCount'],
  'user.invitation_resent': ['rank', 'roleCount'],
  // Entrega del enlace de invitación a quien invita: solo si el correo salió; nunca el enlace ni el token.
  'user.invitation_link_revealed': ['emailSent', 'emailFailure'],
  'role.created': ['permissionCount'],
  'role.updated': ['addedCount', 'removedCount', 'renamed'],
  'role.archived': [],
  // Qué cambió, no solo cuántos: `addedRoles` y `removedRoles` son ids de rol y `addedPermissions` y
  // `removedPermissions` son nombres de permiso, todos separados por coma y TRUNCADOS a elementos completos
  // para caber en 256 caracteres; el total real va en los conteos. Nunca nombres de roles.
  'user.roles_changed': ['addedCount', 'removedCount', 'addedRoles', 'removedRoles'],
  'user.special_permissions_changed': [
    'addedCount',
    'removedCount',
    'addedPermissions',
    'removedPermissions',
  ],
  // Sincronización de plantillas de sistema (B5a): `removed` y `added` son nombres de permisos separados por
  // coma (la auditoría solo admite valores primitivos); nunca contenido de credenciales.
  'role.system_synced': ['roleName', 'removed', 'added'],
  // Baja (governance §2.4). Solo conteos: `reassignedReports` son subordinados, `exposedAccounts` las cuentas
  // con acceso de VER o más que tenía la persona, `reassignedAccounts` y `unassignedAccounts` las que se
  // quedaron sin responsable y a quién se dieron (o a nadie), `revokedShares` y `removedGroups` lo que se le
  // retiró y `rotationTasks` las tareas de rotación creadas. Nunca nombres de cuentas ni de credenciales.
  'user.deactivated': [
    'rotationTasks',
    'reassignedReports',
    'exposedAccounts',
    'reassignedAccounts',
    'unassignedAccounts',
    'revokedShares',
    'removedGroups',
    // Milisegundos que la baja retuvo el bloqueo de la jerarquía de la organización (medición de la baja síncrona).
    'durationMs',
  ],
  // Una por cuenta que se quedó sin responsable en una baja. `receiverId` es el id opaco de quien la recibe;
  // `reason` es `branch` o `nearest_administrator`; `notified` indica si se le avisó por estar fuera de la rama
  // de quien dio la baja; `grant` es `granted` o `upgraded`. La cuenta sin responsable no lleva metadatos.
  'account.offboarding_reassigned': ['leaverId', 'receiverId', 'reason', 'notified', 'grant'],
  'account.offboarding_unassigned': ['leaverId'],
  'user.suspended': [],
  // Restablecimiento de factores (AU-13): `reason` es el motivo escrito de quien lo hizo.
  'user.factors_reset': ['reason'],
  'user.reactivated': [],
  // Cambio de rango: `reason` es el motivo escrito (hasta 500, ver abajo). `removedRoles` es una lista de ids
  // de rol separados por coma, TRUNCADA a ids completos para caber en 256 caracteres; el total real va en
  // `removedRoleCount`. `assignedRole` es el id de la plantilla asignada (o null), `templateSkipped` indica que la persona quedó sin rol
  // porque no se asignó la plantilla (no escalamiento) y `sharedAccountCount` el
  // número de comparticiones vivas que la persona otorgó. Nunca nombres de roles ni de cuentas.
  'user.rank_changed': [
    'fromRank',
    'toRank',
    'reason',
    'removedRoles',
    'removedRoleCount',
    'assignedRole',
    'templateSkipped',
    'sharedAccountCount',
  ],
  'user.manager_changed': ['newManagerId'],
  'authz.denied': ['permission', 'resourceType', 'suppressedCount'],
  // Cuentas de la bóveda. `revokedShares`: comparticiones que se cerraron al archivar.
  'account.created': ['platformId', 'hasOwnerGroup'],
  'account.updated': ['changedFields'],
  'account.archived': ['revokedShares'],
  // Credenciales: nunca el contenido. `version` es el número de versión de la contraseña.
  'credential.created': ['kind'],
  // `closedRotationTasks`: cuántas tareas de rotación atendió esta versión nueva (solo un número).
  'credential.password_changed': ['version', 'closedRotationTasks'],
  // Restaurar crea una versión nueva con el contenido de una anterior: se anotan solo los dos números.
  'credential.version_restored': ['restoredVersion', 'newVersion'],
  'credential.username_copied': [],
  // Importación por CSV (O2a): un solo evento por importación, solo conteos; nunca nombres, usuarios,
  // contraseñas ni contenido del archivo.
  'credential.imported': ['accountsCreated', 'credentialsCreated', 'duplicatesSkipped'],
  // Sin metadatos: revelar no pide motivo; quién, cuándo y qué credencial bastan para la bitácora.
  'credential.revealed': [],
  // Evento crítico: la persona superó el tope de revelaciones por hora (ADR 0031); `limit` es el tope vigente.
  'credential.reveal_limit_exceeded': ['limit'],
  // Segundo factor: nunca el secreto ni el código. `algorithm`, `digits` y `period` son los parámetros públicos
  // del URI; `previousVersion` es la versión del secreto que queda retenida al re-registrar.
  'credential.totp_registered': ['algorithm', 'digits', 'period'],
  // `closedRotationTasks`: tareas de segundo factor expuesto que atendió el factor nuevo (solo un número).
  'credential.totp_confirmed': ['closedRotationTasks'],
  'credential.totp_reregistered': ['algorithm', 'digits', 'period', 'previousVersion'],
  'credential.totp_retired': [],
  'credential.totp_code_issued': [],
  'credential.totp_exported': ['reason'],
  // Desbloqueo anticipado de la confirmación (T5b-3): solo ids y el nivel de escalamiento que se conserva
  // (`lockLevel`) y quién registró el factor pendiente (`registeredBy`, id opaco). Nunca códigos ni secretos.
  'credential.totp_unlocked': ['lockLevel', 'registeredBy'],
  'access.emergency_granted': ['reason', 'expiresInMinutes'],
  // Comparticiones de cuentas. `granteeId` es el id opaco de la persona o del grupo; `expiresAt` es ISO o
  // `null` si no caduca; `rotationTasks` cuenta las tareas de rotación que dejó revocar tras una revelación.
  'share.granted': ['level', 'granteeType', 'granteeId', 'expiresAt'],
  'share.revoked': ['level', 'granteeType', 'granteeId', 'rotationTasks'],
  // Acceso de emergencia (COD-14): VIEW por una hora. `reason` es el motivo escrito de quien lo pidió, `expiresAt` el
  // vencimiento y `notified` cuántas personas que gestionan la cuenta recibieron el aviso.
  'share.emergency_granted': ['level', 'expiresAt', 'reason', 'notified'],
  // Acceso temporal con aprobación (COD-6). `reason` es el motivo escrito de quien pide; `requesterId` y `shareId` son
  // ids opacos; `expiresAt` es ISO y `notified` cuenta a quienes gestionan la cuenta y recibieron el aviso.
  'access_request.created': ['level', 'durationMinutes', 'reason', 'notified'],
  'access_request.approved': ['level', 'requesterId', 'shareId', 'expiresAt'],
  'access_request.denied': ['level', 'requesterId'],
  'access_request.cancelled': ['level'],
  'access_request.expired': ['level', 'requesterId', 'shareId'],
  // Códigos entrantes (ADR 0045). Solo ids opacos y conteos: nunca direcciones, asuntos, códigos ni enlaces.
  // `sourceId` y `viewId` son los ids de la fuente y de la vista; `level` es el nivel de la compartición.
  'inbound.source_created': ['channel'],
  'inbound.source_updated': ['changedFields'],
  'inbound.source_archived': ['revokedShares'],
  'inbound.view_created': ['sourceId', 'templateCount'],
  'inbound.view_updated': ['sourceId', 'addedCount', 'removedCount'],
  'inbound.view_archived': ['sourceId', 'revokedShares'],
  'inbound.view_shared': ['level', 'granteeType', 'granteeId', 'expiresAt'],
  'inbound.view_share_revoked': ['level', 'granteeType', 'granteeId', 'rotationTasks'],
  // Una vez por (persona, elemento extraído), en la primera entrega (ADR 0045 sección 5).
  'inbound.code_read': ['sourceId', 'viewId'],
  // Revelar un restablecimiento (evento crítico): motivo escrito, nunca el valor.
  'inbound.reset_revealed': ['sourceId', 'viewId', 'reason'],
  // Borrar un correo del buzón real (evento crítico) y ver su cuerpo para decidir si borrarlo. Solo el id de la
  // fuente: nunca el asunto, el remitente, el cuerpo ni el UID. El motivo solo acompaña a la vista del cuerpo.
  'inbound.mail_deleted': ['sourceId'],
  'inbound.mail_body_viewed': ['sourceId', 'reason'],
  // Pedir la vista previa y ver el asunto (el cuerpo se audita con `mail_body_viewed`). Nunca el contenido.
  'inbound.mail_preview_requested': ['sourceId', 'kind'],
  'inbound.mail_subject_viewed': ['sourceId'],
  // Integraciones configurables (ADR 0047). Solo el tipo, nombres de campo y conteos: nunca tokens, llaves,
  // identificadores de chat ni el contenido de la configuración. `changedFields` son nombres de campo.
  'integration.created': ['kind'],
  'integration.updated': ['kind', 'changedFields'],
  'integration.secret_rotated': ['kind', 'field', 'secretVersion'],
  'integration.archived': ['kind'],
  // Mensaje de prueba: `outcome` es `sent` o un código estable de fallo; nunca el texto de la respuesta.
  'integration.test_sent': ['kind', 'outcome'],
  // Destinatarios de los avisos de seguridad por Telegram (COD-25, migración 0052). Nunca el identificador de chat
  // ni el código de vinculación. `self` indica que la persona se dio de baja a sí misma; `eventCodes` son los
  // códigos de la lista cerrada de eventos que eligió recibir. `reason` es `permission_lost` cuando el sistema la
  // desvincula porque dejó de tener el permiso.
  'integration.recipient_link_started': ['replacedLink'],
  'integration.recipient_linked': [],
  'integration.recipient_unlinked': ['self', 'reason'],
  'integration.recipient_events_updated': ['eventCodes'],
  // Canales de las alertas de infraestructura de la Raíz (migración 0034): solo booleanos y la versión.
  'integration.alert_settings_updated': ['infraEmail', 'infraTelegram', 'version'],
  // Proveedor OIDC (ADR 0052). Solo el `client_id` público y banderas: nunca el secreto, las URI ni tokens.
  'oidc_client.created': ['clientId', 'isExternal', 'allowRefreshTokens', 'maxRank'],
  'oidc_client.secret_rotated': ['clientId'],
  'oidc_client.disabled': ['clientId'],
  // Concesiones borradas porque la sesión o la persona dejó de valer (ADR 0051 §3).
  'oidc.grants_revoked': ['reason', 'count'],
  'audit.chain_verified': ['checked'],
  'auth.login_failed': [],
  'auth.login_password_verified': [],
  'auth.mfa_verified': [],
  'auth.mfa_failed': [],
  'auth.recovery_code_used': [],
  'auth.passkey_login': [],
  'auth.passkey_registered': [],
  'auth.passkey_revoked': [],
  'auth.passkey_registration_failed': [],
  'auth.passkey_revoke_failed': [],
  'auth.emergency_code_used': ['alertRecipients'],
  'auth.emergency_alert_incomplete': ['recipients', 'failed'],
  // `kind`: qué aviso a la persona no salió (recovery_code_used, passkey_added, passkey_removed).
  'auth.security_notice_failed': ['kind'],
  'auth.root_recovered': ['codesIssued', 'alertRecipients'],
  'auth.root_recovery_rejected': [],
  'auth.root_password_regenerated': [],
  'auth.root_password_regeneration_rejected': [],
  'auth.emergency_codes_reissued': ['codesIssued'],
  'auth.totp_enrolled': [],
  'auth.reauthenticated': [],
  'auth.reauthenticated_passkey': [],
  // Reautenticación pedida por una aplicación OIDC (prompt=login o max_age): renueva mfa_at.
  'auth.sso_reauthenticated': [],
  'auth.sso_reauthenticated_passkey': [],
  'auth.reauth_failed': [],
  'auth.logout': [],
  'auth.session_revoked': [],
  'user.sessions_revoked': [],
  // Transferencia de la Raíz (L22 de la bitácora ODD del 2026-11-04). Solo ids, fechas y conteos.
  'root_transfer.requested': ['fromUserId', 'toUserId', 'expiresAt'],
  'root_transfer.accepted': ['fromUserId', 'toUserId', 'executesAt'],
  'root_transfer.cancelled': ['fromUserId', 'toUserId', 'reason'],
  'root_transfer.expired': ['fromUserId', 'toUserId'],
  'root_transfer.completed': [
    'fromUserId',
    'toUserId',
    'reassignedReports',
    'emergencyCodesInvalidated',
  ],
  // Grupos (permisos `group.create` y `group.manage_members`). Solo ids y el papel; nunca el nombre.
  'group.created': [],
  'group.member_added': ['userId', 'role'],
  'group.member_removed': ['userId', 'role'],
  'auth.password_changed': [],
  'organization.provisioned': [],
  'auth.password_change_failed': [],
  'user.invitation_accepted': [],
  // Reservadas para el broker (fase 7); existen para que los nombres no choquen después.
  'credential.injected': [],
  'broker.session.started': [],
  'credential.rotated_by_system': [],
};

const ACTION_PATTERN = /^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/;
const MAX_STRING_LENGTH = 256;
/**
 * Campos de texto libre que admiten más de 256 caracteres. El motivo escrito de exportar un secreto 2FA, del
 * acceso de emergencia o de revelar un restablecimiento llega a 500 (`REVEAL_REASON_MAX_LENGTH`): truncarlo
 * dejaría un rastro incompleto de por qué se abrió un secreto.
 */
const FIELD_MAX_STRING_LENGTH: Readonly<Record<string, number>> = { reason: 500 };

/**
 * Devuelve solo los campos permitidos. Un campo fuera de la lista o un valor no primitivo
 * se rechaza (no se descarta en silencio): un error visible es mejor que perder el rastro.
 */
export function sanitizeMetadata(action: string, metadata: AuditMetadata): AuditMetadata {
  if (!ACTION_PATTERN.test(action)) {
    throw new DomainError('AUDIT.METADATA_FIELD_NOT_ALLOWED', 'Invalid audit action name', {
      action,
    });
  }
  const allowed = AUDIT_METADATA_ALLOWLIST[action] ?? [];
  const clean: Record<string, AuditMetadataValue> = {};
  for (const [field, value] of Object.entries(metadata)) {
    if (!allowed.includes(field)) {
      throw new DomainError(
        'AUDIT.METADATA_FIELD_NOT_ALLOWED',
        'Audit metadata field not allowed',
        {
          action,
          field,
        },
      );
    }
    const maxLength = FIELD_MAX_STRING_LENGTH[field] ?? MAX_STRING_LENGTH;
    if (typeof value === 'string' && value.length > maxLength) {
      throw new DomainError('AUDIT.METADATA_FIELD_NOT_ALLOWED', 'Audit metadata value too long', {
        action,
        field,
      });
    }
    clean[field] = value;
  }
  return clean;
}
