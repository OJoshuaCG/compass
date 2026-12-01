import { z } from 'zod';

import { fixedOrderPageQuerySchema } from './pagination.js';
import { safeText } from './text.js';

/**
 * Categorías con las que la pantalla de auditoría agrupa los eventos. `denied` agrupa por resultado
 * (negaciones y fallos, sea cual sea la acción); las demás agrupan por acción.
 */
export const AUDIT_CATEGORIES = ['reveal', 'totp', 'share', 'people', 'session', 'denied'] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

/** Periodos que ofrece la pantalla; el servidor los resuelve contra su propio reloj. */
export const AUDIT_RANGES = ['24h', '7d', '30d'] as const;
export type AuditRange = (typeof AUDIT_RANGES)[number];

export const AUDIT_OUTCOMES = ['success', 'denied', 'failure'] as const;

/** Largo máximo de la búsqueda por persona o acción. */
export const AUDIT_SEARCH_MAX_LENGTH = 100;

/** Orden fijo (del más reciente al más antiguo): solo cursor, tamaño de página, filtros y búsqueda. */
export const auditEventsQuerySchema = fixedOrderPageQuerySchema.extend({
  type: z.enum(AUDIT_CATEGORIES).optional(),
  range: z.enum(AUDIT_RANGES).default('7d'),
  q: safeText({ max: AUDIT_SEARCH_MAX_LENGTH }).optional(),
});
export type AuditEventsQuery = z.infer<typeof auditEventsQuerySchema>;

/** Los metadatos de auditoría solo admiten valores primitivos (lista blanca por acción). */
const auditMetadataSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()]),
);

/**
 * Un evento de la bitácora. `seq` viaja como texto porque la secuencia es `bigint`. Los nombres de
 * personas se resuelven en el servidor; el nombre del objeto solo se resuelve para personas y, para
 * quien lee toda la auditoría, también para cuentas y credenciales (ver `targetName`).
 */
export const auditEventSchema = z.object({
  id: z.uuid(),
  seq: z.string(),
  createdAt: z.iso.datetime(),
  /** Acción en formato `dominio.verbo`. La pantalla la traduce; una acción desconocida se muestra tal cual. */
  action: z.string(),
  outcome: z.enum(AUDIT_OUTCOMES),
  reasonCode: z.string().nullable(),
  /** `null` en eventos de sistema o previos a la autenticación. */
  actor: z.object({ id: z.uuid(), displayName: z.string() }).nullable(),
  targetType: z.string().nullable(),
  targetId: z.uuid().nullable(),
  /**
   * Nombre legible del objeto: siempre para personas; para cuentas y credenciales solo cuando quien
   * lee tiene `audit.read_all` (quien lee solo su ámbito puede no tener acceso a esa cuenta). `null`
   * si no se pudo resolver, y entonces la pantalla muestra el tipo del objeto.
   */
  targetName: z.string().nullable(),
  ip: z.string().nullable(),
  requestId: z.string().nullable(),
  metadata: auditMetadataSchema,
  prevHash: z.string(),
  hash: z.string(),
});
export type AuditEventView = z.infer<typeof auditEventSchema>;

/** Último eslabón de la cadena de la organización. Solo lo ve quien lee toda la auditoría. */
export const auditChainSummarySchema = z.object({
  /** Número de eventos de la cadena (el `seq` del último; empieza en 1). `"0"` si aún no hay eventos. */
  totalEvents: z.string(),
  lastHash: z.string().nullable(),
  lastEventAt: z.iso.datetime().nullable(),
});
export type AuditChainSummary = z.infer<typeof auditChainSummarySchema>;
