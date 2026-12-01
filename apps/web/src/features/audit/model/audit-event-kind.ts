import type { AuditCategory, AuditEventView } from '@iam/contracts';

/**
 * Agrupación de acciones por tipo. Refleja la del servidor (el filtro de tipo de la API usa los
 * mismos patrones): termina en `%` para un prefijo y no lleva comodín para una acción exacta. Aquí
 * solo sirve para elegir el ícono y la etiqueta de cada fila; el filtro lo aplica el servidor.
 */
const ACTION_PATTERNS: Readonly<Record<Exclude<AuditCategory, 'denied'>, readonly string[]>> = {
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

const PREFIX_WILDCARD = '%';

function matchesPattern(action: string, pattern: string): boolean {
  return pattern.endsWith(PREFIX_WILDCARD)
    ? action.startsWith(pattern.slice(0, -PREFIX_WILDCARD.length))
    : action === pattern;
}

/**
 * Tipo con el que se presenta un evento. Una negación o un fallo es siempre `denied`, sea cual sea
 * la acción (igual que el filtro del servidor); una acción sin grupo devuelve `undefined`.
 */
export function eventCategory(
  event: Pick<AuditEventView, 'action' | 'outcome'>,
): AuditCategory | undefined {
  if (event.outcome !== 'success') return 'denied';
  for (const [category, patterns] of Object.entries(ACTION_PATTERNS)) {
    if (patterns.some((pattern) => matchesPattern(event.action, pattern))) {
      return category as AuditCategory;
    }
  }
  return undefined;
}

const SHORT_HASH_EDGE = 4;

/** Hash abreviado para la tabla y la cadena; el completo está en el detalle. */
export function shortHash(hash: string): string {
  return `${hash.slice(0, SHORT_HASH_EDGE)}…${hash.slice(-SHORT_HASH_EDGE)}`;
}
