import type { AuditCategory } from '@iam/contracts';

/**
 * Agrupación de acciones para el filtro de la pantalla de auditoría. Cada entrada es un patrón de
 * `LIKE` sobre la acción: termina en `%` para un prefijo y no lleva comodines para una acción exacta.
 *
 * `denied` no está aquí a propósito: agrupa por resultado (negación o fallo), no por acción, y lo
 * resuelve el lector con `outcome`. Una acción sin categoría solo aparece sin filtro de tipo.
 *
 * Los patrones son constantes del código, nunca texto de quien consulta: así el filtro no puede
 * convertirse en una inyección de comodines.
 */
export const AUDIT_CATEGORY_ACTION_PATTERNS: Readonly<
  Record<Exclude<AuditCategory, 'denied'>, readonly string[]>
> = {
  reveal: [
    'credential.revealed',
    'credential.reveal_limit_exceeded',
    'inbound.reset_revealed',
    'inbound.mail_body_viewed',
    'inbound.mail_subject_viewed',
    'user.invitation_link_revealed',
  ],
  totp: ['credential.totp_%'],
  share: ['share.%', 'inbound.view_shared', 'inbound.view_share_revoked'],
  people: [
    'user.%',
    'role.%',
    'root_transfer.%',
    'group.%',
    'account.offboarding_%',
    'organization.%',
  ],
  session: ['auth.%'],
};

/** Valor que el lector aplica a `outcome` para la categoría `denied`. */
export const AUDIT_NON_SUCCESS_OUTCOMES = ['denied', 'failure'] as const;

/**
 * Alcance de lo que una persona puede leer de la auditoría (governance.md §1.3). Lo decide el caso de
 * uso a partir de los permisos; el lector solo lo traduce a consulta.
 * - `organization`: toda la auditoría de la organización (`audit.read_all` o la Raíz).
 * - `subtree`: lo que hizo la persona o su subárbol de gestión, lo que se hizo sobre esas personas y lo que
 *   se hizo sobre los recursos que ella gestiona (nivel MANAGE) (`audit.read_scope`). Los eventos sin persona
 *   (de sistema o previos a iniciar sesión) quedan fuera.
 */
export type AuditReadScope =
  { readonly kind: 'organization' } | { readonly kind: 'subtree'; readonly readerId: string };
