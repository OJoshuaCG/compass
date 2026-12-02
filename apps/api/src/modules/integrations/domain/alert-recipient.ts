/**
 * Destinatarios de los avisos de seguridad por Telegram (COD-25, ADR 0047).
 *
 * Cada persona con permiso de administrar el canal vincula su PROPIO chat con un código de un solo uso; nadie
 * puede apuntar los avisos a un chat que su dueña no confirmó.
 */

/**
 * Eventos críticos que una persona puede recibir (decididos por el dueño el 2026-12-02). Es la misma lista
 * cerrada que la restricción de `alert_recipients.event_codes`: agregar uno exige una migración.
 */
export const SECURITY_ALERT_EVENT_CODES = [
  'emergency_access_granted',
  'totp_exported',
  'root_transfer',
  'emergency_code_used',
  'reveal_limit_exceeded',
] as const;

export type SecurityAlertEventCode = (typeof SECURITY_ALERT_EVENT_CODES)[number];

export function isSecurityAlertEventCode(value: string): value is SecurityAlertEventCode {
  return (SECURITY_ALERT_EVENT_CODES as readonly string[]).includes(value);
}

export type AlertRecipientStatus = 'pending' | 'linked' | 'unlinked';

/** Cuánto vale el código de vinculación: lo justo para abrir Telegram y mandarlo. */
export const LINK_CODE_TTL_MS = 15 * 60 * 1000;

/** 16 bytes aleatorios (128 bits): no se puede adivinar mandando códigos al bot. */
export const LINK_CODE_BYTES = 16;
