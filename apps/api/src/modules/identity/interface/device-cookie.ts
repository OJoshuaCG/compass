import type { FastifyReply, FastifyRequest } from 'fastify';

import './fastify-augment.js';

/**
 * Cookie de «navegador ya visto» (COD-23): un identificador aleatorio de larga duración, sin ningún dato de la
 * persona y sin guardarse en el servidor. Solo sirve para decidir si un inicio de sesión llega desde un
 * navegador nuevo y hay que avisar. No es una credencial: no autentica ni da acceso a nada.
 *
 * Límite aceptado a propósito (decisión de la persona dueña: «sencillo», sin guardar nada ni firmar): la cookie
 * no está firmada, así que cualquier valor no vacío cuenta como «navegador visto». Quien ya tuviera la contraseña
 * y el segundo factor y conociera este diseño podría inventarla y evitar el aviso. El aviso protege contra el uso
 * ordinario de credenciales robadas, no contra ese atacante; la auditoría y la lista de sesiones siguen ahí.
 *
 * Mismas banderas que la cookie de sesión (`__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`).
 */
export const DEVICE_COOKIE = '__Host-device';

/** Los navegadores limitan las cookies a unos 400 días; se renueva con cada inicio de sesión desde el navegador. */
const DEVICE_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

const BASE = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const;

/** ¿Este navegador ya inició sesión antes? Una cookie vacía cuenta como ausente. */
export function hasKnownDeviceCookie(request: FastifyRequest): boolean {
  const value = request.cookies[DEVICE_COOKIE];
  return typeof value === 'string' && value !== '';
}

/**
 * Marca el navegador como visto. Conserva el identificador si ya había uno; si no, usa `issueDeviceId` (el
 * aleatorio lo emite la capa de aplicación: la criptografía solo vive en `modules/crypto`).
 */
export function markDeviceAsKnown(
  request: FastifyRequest,
  reply: FastifyReply,
  issueDeviceId: () => string,
): void {
  const value = hasKnownDeviceCookie(request)
    ? (request.cookies[DEVICE_COOKIE] ?? '')
    : issueDeviceId();
  void reply.setCookie(DEVICE_COOKIE, value, { ...BASE, maxAge: DEVICE_COOKIE_MAX_AGE_SECONDS });
}
