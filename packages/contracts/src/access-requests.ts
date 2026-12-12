import { z } from 'zod';

import { shareLevelSchema } from './accounts.js';
import { safeText } from './text.js';

/**
 * Acceso temporal con aprobación (docs/business/governance.md §4, COD-6): la persona pide un nivel de acceso a una
 * cuenta con un motivo y una duración; otra persona con MANAGE sobre la cuenta y el permiso de aprobar decide. Al
 * aprobar se crea una compartición con vencimiento. El máximo no es configurable todavía (sin tabla de ajustes).
 */
export const ACCESS_REQUEST_MAX_DURATION_MINUTES = 8 * 60;
export const ACCESS_REQUEST_MIN_DURATION_MINUTES = 15;
export const ACCESS_REQUEST_REASON_MIN_LENGTH = 10;
export const ACCESS_REQUEST_REASON_MAX_LENGTH = 500;

export const ACCESS_REQUEST_STATUSES = [
  'pending',
  'approved',
  'denied',
  'cancelled',
  'expired',
] as const;
export const accessRequestStatusSchema = z.enum(ACCESS_REQUEST_STATUSES);
export type AccessRequestStatus = z.infer<typeof accessRequestStatusSchema>;

export const createAccessRequestSchema = z.object({
  accountId: z.uuid(),
  level: shareLevelSchema,
  reason: safeText({
    min: ACCESS_REQUEST_REASON_MIN_LENGTH,
    max: ACCESS_REQUEST_REASON_MAX_LENGTH,
  }),
  durationMinutes: z
    .number()
    .int()
    .min(ACCESS_REQUEST_MIN_DURATION_MINUTES)
    .max(ACCESS_REQUEST_MAX_DURATION_MINUTES),
});
export type CreateAccessRequest = z.infer<typeof createAccessRequestSchema>;

/** Una solicitud con los nombres visibles de la cuenta y de las personas, para mostrarla. */
export const accessRequestSchema = z.object({
  id: z.uuid(),
  accountId: z.uuid(),
  accountName: z.string(),
  requesterId: z.uuid(),
  requesterName: z.string(),
  level: shareLevelSchema,
  reason: z.string(),
  durationMinutes: z.number().int(),
  status: accessRequestStatusSchema,
  createdAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  /** Cuándo vence el acceso concedido; `null` si la solicitud no se aprobó. */
  expiresAt: z.iso.datetime().nullable(),
});
export type AccessRequest = z.infer<typeof accessRequestSchema>;
