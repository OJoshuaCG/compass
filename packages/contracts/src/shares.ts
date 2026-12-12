import { z } from 'zod';

import { shareLevelSchema } from './accounts.js';
import { safeText } from './text.js';

/** A quién se comparte una cuenta: una persona o un grupo. */
export const SHARE_GRANTEE_TYPES = ['user', 'group'] as const;
export const shareGranteeTypeSchema = z.enum(SHARE_GRANTEE_TYPES);
export type ShareGranteeType = z.infer<typeof shareGranteeTypeSchema>;

/** Una compartición vigente de una cuenta. `granteeName` es el nombre visible de la persona o del grupo. */
export const shareSchema = z.object({
  id: z.uuid(),
  accountId: z.uuid(),
  granteeType: shareGranteeTypeSchema,
  granteeId: z.uuid(),
  granteeName: z.string(),
  level: shareLevelSchema,
  /** `null` cuando el acceso no caduca. */
  expiresAt: z.iso.datetime().nullable(),
  grantedBy: z.uuid(),
  createdAt: z.iso.datetime(),
});
export type Share = z.infer<typeof shareSchema>;

export const createShareRequestSchema = z.object({
  granteeType: shareGranteeTypeSchema,
  granteeId: z.uuid(),
  level: shareLevelSchema,
  /** Opcional; si viaja debe ser futura y no superar un año (la regla la aplica el servidor). */
  expiresAt: z.iso.datetime().optional(),
});
export type CreateShareRequest = z.infer<typeof createShareRequestSchema>;

/**
 * Acceso de emergencia (docs/business/permissions-and-sharing.md §9, COD-14): quien tiene el permiso se concede VIEW a
 * una cuenta por una hora, con reautenticación y un motivo escrito. No se renueva solo: pasada la hora, el acceso
 * termina; pedir otro deja otro evento en la auditoría.
 */
export const EMERGENCY_ACCESS_DURATION_MINUTES = 60;
export const EMERGENCY_ACCESS_REASON_MIN_LENGTH = 10;
export const EMERGENCY_ACCESS_REASON_MAX_LENGTH = 500;
export const emergencyAccessRequestSchema = z.object({
  reason: safeText({
    min: EMERGENCY_ACCESS_REASON_MIN_LENGTH,
    max: EMERGENCY_ACCESS_REASON_MAX_LENGTH,
  }),
});
export type EmergencyAccessRequest = z.infer<typeof emergencyAccessRequestSchema>;

export const emergencyAccessResponseSchema = z.object({ expiresAt: z.iso.datetime() });
export type EmergencyAccessResponse = z.infer<typeof emergencyAccessResponseSchema>;
