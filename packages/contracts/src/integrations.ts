import { z } from 'zod';

/** Canales de Telegram configurables (ADR 0047). El de infraestructura es solo de la Raíz. */
export const TELEGRAM_INTEGRATION_KIND_VALUES = ['telegram_infra', 'telegram_security'] as const;
export const telegramIntegrationKindSchema = z.enum(TELEGRAM_INTEGRATION_KIND_VALUES);
export type TelegramIntegrationKindValue = z.infer<typeof telegramIntegrationKindSchema>;

/**
 * Los esquemas solo acotan el tamaño: el formato del token y del chat lo valida el caso de uso, que
 * rechaza con `VALIDATION.FAILED` y el nombre del campo, sin devolver nunca el valor recibido.
 */
const botTokenInputSchema = z.string().min(1).max(200);
const chatIdInputSchema = z.string().min(1).max(40);
const integrationNameInputSchema = z.string().min(1).max(400);

export const createTelegramIntegrationRequestSchema = z.object({
  kind: telegramIntegrationKindSchema,
  name: integrationNameInputSchema,
  /** Solo el canal de infraestructura lo pide; en el de seguridad cada persona vincula el suyo. */
  chatId: chatIdInputSchema.optional(),
  botToken: botTokenInputSchema,
});
export type CreateTelegramIntegrationRequest = z.infer<
  typeof createTelegramIntegrationRequestSchema
>;

export const updateTelegramIntegrationRequestSchema = z.object({
  name: integrationNameInputSchema,
  chatId: chatIdInputSchema.optional(),
});
export type UpdateTelegramIntegrationRequest = z.infer<
  typeof updateTelegramIntegrationRequestSchema
>;

export const rotateTelegramBotTokenRequestSchema = z.object({
  botToken: botTokenInputSchema,
});
export type RotateTelegramBotTokenRequest = z.infer<typeof rotateTelegramBotTokenRequestSchema>;

/** Una integración tal como se muestra: el token nunca sale, solo si existe uno guardado. */
export const telegramIntegrationSchema = z.object({
  id: z.uuid(),
  kind: telegramIntegrationKindSchema,
  name: z.string(),
  status: z.enum(['active', 'archived']),
  chatId: z.string().nullable(),
  hasBotToken: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type TelegramIntegration = z.infer<typeof telegramIntegrationSchema>;

export const telegramIntegrationsResponseSchema = z.object({
  data: z.array(telegramIntegrationSchema),
});
export type TelegramIntegrationsResponse = z.infer<typeof telegramIntegrationsResponseSchema>;

/** Resultado de enviar un mensaje de prueba: `sent` o el código estable de fallo, nunca el texto de Telegram. */
export const telegramTestResultSchema = z.object({ outcome: z.string().min(1) });
export type TelegramTestResult = z.infer<typeof telegramTestResultSchema>;

/**
 * Canales de las alertas de infraestructura de la Raíz: correo y/o Telegram (decisión del dueño del
 * 2026-11-04). Al menos uno debe quedar encendido; lo valida el caso de uso.
 */
export const infrastructureAlertChannelsSchema = z.object({
  email: z.boolean(),
  telegram: z.boolean(),
});
export type InfrastructureAlertChannels = z.infer<typeof infrastructureAlertChannelsSchema>;

/** `version` 0 significa que aún no hay ajuste guardado y rige el valor por omisión (ambos encendidos). */
export const alertSettingsSchema = z.object({
  infrastructure: infrastructureAlertChannelsSchema,
  version: z.number().int().min(0),
  updatedAt: z.iso.datetime().nullable(),
});
export type AlertSettings = z.infer<typeof alertSettingsSchema>;

export const updateAlertSettingsRequestSchema = z.object({
  infrastructure: infrastructureAlertChannelsSchema,
  expectedVersion: z.number().int().min(0),
});
export type UpdateAlertSettingsRequest = z.infer<typeof updateAlertSettingsRequestSchema>;

/**
 * Servidor SMTP de una organización (ADR 0047, enmienda del 2026-11-17). Los esquemas solo acotan el
 * tamaño: host, puerto, seguridad y remitente los valida el caso de uso, que rechaza con
 * `VALIDATION.FAILED` y el nombre del campo, sin devolver nunca el valor recibido.
 */
export const SMTP_SECURITY_VALUES = ['starttls', 'tls'] as const;
export const smtpSecuritySchema = z.enum(SMTP_SECURITY_VALUES);
export type SmtpSecurityValue = z.infer<typeof smtpSecuritySchema>;

/**
 * Topes de los campos del servidor SMTP: una sola fuente para el contrato, el caso de uso y el formulario.
 * El host sigue el máximo de un nombre DNS (RFC 1035) y el usuario y el remitente el de una dirección
 * (RFC 5321).
 */
export const SMTP_LIMITS = {
  hostMaxLength: 253,
  usernameMaxLength: 254,
  fromAddressMaxLength: 254,
  passwordMaxLength: 512,
  portMin: 1,
  portMax: 65_535,
} as const;

/**
 * Campos que deciden a dónde y cómo se entrega la contraseña guardada. Si alguno cambia, la misma petición
 * debe traer la contraseña nueva: la guardada nunca viaja a un destino distinto del que se tecleó con ella.
 */
export const SMTP_DESTINATION_FIELDS = ['host', 'port', 'security', 'username'] as const;
type SmtpDestination = Pick<SmtpSettings, (typeof SMTP_DESTINATION_FIELDS)[number]>;

export function smtpDestinationChanged(current: SmtpDestination, next: SmtpDestination): boolean {
  return SMTP_DESTINATION_FIELDS.some((field) => current[field] !== next[field]);
}

const smtpSettingsFieldsShape = {
  name: z.string().min(1).max(400),
  host: z.string().min(1).max(SMTP_LIMITS.hostMaxLength),
  port: z.number().int().min(SMTP_LIMITS.portMin).max(SMTP_LIMITS.portMax),
  security: smtpSecuritySchema,
  username: z.string().min(1).max(SMTP_LIMITS.usernameMaxLength),
  fromAddress: z.string().min(1).max(SMTP_LIMITS.fromAddressMaxLength),
};
const smtpPasswordInputSchema = z.string().min(1).max(SMTP_LIMITS.passwordMaxLength);

export const createSmtpSettingsRequestSchema = z.object({
  ...smtpSettingsFieldsShape,
  password: smtpPasswordInputSchema,
});
export type CreateSmtpSettingsRequest = z.infer<typeof createSmtpSettingsRequestSchema>;

/**
 * La contraseña es opcional al editar, pero obligatoria si cambia el servidor, el puerto, la seguridad o el
 * usuario y ya hay una guardada: así la contraseña guardada nunca viaja a un destino distinto del que se
 * tecleó con ella. La regla la hace cumplir el caso de uso.
 */
export const updateSmtpSettingsRequestSchema = z.object({
  ...smtpSettingsFieldsShape,
  password: smtpPasswordInputSchema.optional(),
});
export type UpdateSmtpSettingsRequest = z.infer<typeof updateSmtpSettingsRequestSchema>;

/**
 * Comprobación de la conexión con lo que la persona acaba de teclear, sin guardar nada ni enviar correo. La
 * contraseña siempre viaja en la petición: la guardada no se reutiliza aquí, así nunca se descifra un
 * secreto para probarlo contra un destino que la persona acaba de escribir.
 */
export const verifySmtpConnectionRequestSchema = z.object({
  host: smtpSettingsFieldsShape.host,
  port: smtpSettingsFieldsShape.port,
  security: smtpSettingsFieldsShape.security,
  username: smtpSettingsFieldsShape.username,
  password: smtpPasswordInputSchema,
});
export type VerifySmtpConnectionRequest = z.infer<typeof verifySmtpConnectionRequestSchema>;

export const rotateSmtpPasswordRequestSchema = z.object({ password: smtpPasswordInputSchema });
export type RotateSmtpPasswordRequest = z.infer<typeof rotateSmtpPasswordRequestSchema>;

/** Un servidor SMTP tal como se muestra: la contraseña nunca sale, solo si existe una guardada. */
export const smtpSettingsSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  status: z.enum(['active', 'archived']),
  host: z.string(),
  port: z.number().int(),
  security: smtpSecuritySchema,
  username: z.string(),
  fromAddress: z.string(),
  hasPassword: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type SmtpSettings = z.infer<typeof smtpSettingsSchema>;

export const smtpSettingsResponseSchema = z.object({ data: z.array(smtpSettingsSchema) });
export type SmtpSettingsResponse = z.infer<typeof smtpSettingsResponseSchema>;

/** Resultado de la prueba: `sent` o un código estable de fallo, nunca el texto del servidor SMTP. */
export const smtpTestResultSchema = z.object({ outcome: z.string().min(1) });
export type SmtpTestResult = z.infer<typeof smtpTestResultSchema>;

/**
 * Destinatarios de los avisos de seguridad por Telegram (COD-25, ADR 0047). La lista de eventos es la misma
 * lista cerrada que la restricción de `alert_recipients.event_codes`. El chat de cada persona nunca sale.
 */
export const SECURITY_ALERT_EVENT_CODE_VALUES = [
  'emergency_access_granted',
  'totp_exported',
  'root_transfer',
  'emergency_code_used',
  'reveal_limit_exceeded',
] as const;
export const securityAlertEventCodeSchema = z.enum(SECURITY_ALERT_EVENT_CODE_VALUES);
export type SecurityAlertEventCodeValue = z.infer<typeof securityAlertEventCodeSchema>;

export const securityRecipientSchema = z.object({
  userId: z.uuid(),
  displayName: z.string(),
  /** pending: espera el código en el bot; linked: chat confirmado; unlinked: dada de baja. */
  status: z.enum(['pending', 'linked', 'unlinked']),
  eventCodes: z.array(securityAlertEventCodeSchema),
  /** Hasta cuándo vale el código pendiente; `null` si no hay uno. */
  linkExpiresAt: z.iso.datetime().nullable(),
  linkedAt: z.iso.datetime().nullable(),
  /** La fila es la de quien consulta. */
  isSelf: z.boolean(),
});
export type SecurityRecipient = z.infer<typeof securityRecipientSchema>;

export const securityRecipientsResponseSchema = z.object({
  data: z.array(securityRecipientSchema),
});
export type SecurityRecipientsResponse = z.infer<typeof securityRecipientsResponseSchema>;

/** El código se muestra una sola vez: la plataforma guarda solo su huella. */
export const securityLinkCodeResponseSchema = z.object({
  code: z.string(),
  expiresAt: z.iso.datetime(),
});
export type SecurityLinkCodeResponse = z.infer<typeof securityLinkCodeResponseSchema>;

/** Al menos un evento; la lista exacta la valida el caso de uso. */
export const updateSecurityRecipientEventsRequestSchema = z.object({
  eventCodes: z.array(z.string().min(1).max(60)).min(1).max(20),
});
export type UpdateSecurityRecipientEventsRequest = z.infer<
  typeof updateSecurityRecipientEventsRequestSchema
>;
