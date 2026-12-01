/**
 * Contrato entre la API y el proceso que genera los códigos TOTP (COD-4, ADR 0053). Una sola petición:
 * `POST /code` con una referencia (organización, credencial e instante) y una sola respuesta: el código.
 * Nunca viaja la semilla, el URI ni ningún dato de la persona.
 */
import { z } from 'zod';

export const TOTP_GENERATOR_CODE_PATH = '/code';

/** Tope del cuerpo que acepta el servidor: la petición real mide unos 150 bytes. */
export const TOTP_GENERATOR_MAX_BODY_BYTES = 1024;

/**
 * Cuánto se puede separar el instante pedido del reloj del generador. La API pide «ahora» y, cerca del fin del
 * paso, el instante del paso siguiente (menos de 30 s después): dos minutos sobran y acotan lo que alguien con
 * acceso al canal podría pedir (no puede obtener códigos de un futuro lejano).
 */
export const TOTP_GENERATOR_MAX_CLOCK_SKEW_MS = 2 * 60 * 1000;

export const totpGeneratorRequestSchema = z.object({
  organizationId: z.uuid(),
  credentialId: z.uuid(),
  at: z.iso.datetime(),
});
export type TotpGeneratorRequest = z.infer<typeof totpGeneratorRequestSchema>;

export const TOTP_GENERATOR_ERRORS = {
  /** La petición no es válida (forma, instante fuera de rango). */
  badRequest: 'BAD_REQUEST',
  /** La credencial no tiene un segundo factor vigente en esa organización. */
  credentialNotFound: 'CREDENTIAL_NOT_FOUND',
  /** El generador no pudo producir el código (KMS, base de datos): reintentar luego. */
  unavailable: 'UNAVAILABLE',
  /** Ruta o método desconocido. */
  route: 'ROUTE',
} as const;

export const totpGeneratorSuccessSchema = z.object({ code: z.string().regex(/^\d{6,8}$/) });
export const totpGeneratorFailureSchema = z.object({
  error: z.enum([
    TOTP_GENERATOR_ERRORS.badRequest,
    TOTP_GENERATOR_ERRORS.credentialNotFound,
    TOTP_GENERATOR_ERRORS.unavailable,
    TOTP_GENERATOR_ERRORS.route,
  ]),
});
