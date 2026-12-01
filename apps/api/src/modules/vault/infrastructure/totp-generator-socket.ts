/**
 * Abre el socket Unix del proceso generador de códigos TOTP (COD-4, ADR 0053) con los permisos correctos desde el
 * primer instante.
 *
 * Invariantes de seguridad
 * - El control de acceso de este canal son los permisos del archivo (no hay firma en la petición): por eso el
 *   socket NUNCA existe con permisos más abiertos que `0660`, ni siquiera entre `listen` y `chmod`. Se fija la
 *   `umask` del proceso mientras se crea y se vuelve a afirmar el modo con `chmod`.
 * - Un socket viejo de una corrida anterior que no se limpió se borra antes de escuchar.
 */
import { chmod, rm } from 'node:fs/promises';
import type { Server } from 'node:net';

/** Lectura y escritura para el dueño y el grupo; nada para los demás. */
export const TOTP_GENERATOR_SOCKET_MODE = 0o660;
/** Complemento del modo para la `umask` (quita todo permiso a «otros» y la ejecución a dueño y grupo). */
const SOCKET_UMASK = 0o117;

export async function listenOnPrivateSocket(server: Server, socketPath: string): Promise<void> {
  await rm(socketPath, { force: true });
  const previousUmask = process.umask(SOCKET_UMASK);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } finally {
    process.umask(previousUmask);
  }
  await chmod(socketPath, TOTP_GENERATOR_SOCKET_MODE);
}
