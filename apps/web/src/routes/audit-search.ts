import { AUDIT_CATEGORIES, AUDIT_RANGES, AUDIT_SEARCH_MAX_LENGTH } from '@iam/contracts';
import { z } from 'zod';

/**
 * Estado de la auditoría en la URL (docs/frontend.md §6.2): tipo, periodo, búsqueda y límite.
 * Cada campo degrada a un valor válido con `.catch`; sin `type` se muestran todos los tipos.
 */
export const auditSearchSchema = z.object({
  type: z.enum(AUDIT_CATEGORIES).optional().catch(undefined),
  range: z.enum(AUDIT_RANGES).default('7d').catch('7d'),
  limit: z
    .union([z.literal(10), z.literal(25), z.literal(50), z.literal(100)])
    .default(25)
    .catch(25),
  q: z.string().max(AUDIT_SEARCH_MAX_LENGTH).optional().catch(undefined),
});
