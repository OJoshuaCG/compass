/**
 * SENSIBLE (ruta protegida: generación de secretos). Esta prueba la debe revisar una persona.
 * El socket del generador es el único control de acceso del canal (sin firma, ADR 0053): nunca debe existir con
 * permisos más abiertos que 0660, y ninguna `umask` heredada puede abrirlo.
 */
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { TOTP_GENERATOR_SOCKET_MODE, listenOnPrivateSocket } from './totp-generator-socket.js';

const PERMISSION_BITS = 0o777;
const directories: string[] = [];
const servers: Server[] = [];
/** Fija una máscara y devuelve la anterior; `process.umask()` sin argumento está obsoleto (condición de carrera). */
const setUmask = (mask: number): number => process.umask(mask);
const originalUmask = setUmask(0o022);
setUmask(originalUmask);

afterEach(async () => {
  setUmask(originalUmask);
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function freshPath(): string {
  const directory = mkdtempSync(join(tmpdir(), 'totp-socket-'));
  directories.push(directory);
  return join(directory, 'generator.sock');
}

async function open(path: string): Promise<void> {
  const server = createServer();
  servers.push(server);
  await listenOnPrivateSocket(server, path);
}

describe('listenOnPrivateSocket', () => {
  it('crea el socket con modo 0660', async () => {
    const path = freshPath();

    await open(path);

    expect(statSync(path).mode & PERMISSION_BITS).toBe(TOTP_GENERATOR_SOCKET_MODE);
  });

  // SENSIBLE (revisión humana): con una umask abierta heredada del contenedor el socket no queda abierto a todos.
  it('aunque el proceso herede una umask 000, el socket no queda abierto a «otros»', async () => {
    setUmask(0o000);
    const path = freshPath();

    await open(path);

    expect(statSync(path).mode & PERMISSION_BITS).toBe(TOTP_GENERATOR_SOCKET_MODE);
  });

  // SENSIBLE (revisión humana): la ventana entre `listen` y `chmod` no existe. El modo se lee en el mismo instante en que
  // el socket empieza a escuchar, antes de cualquier `chmod`.
  it('desde el primer instante no concede ningún permiso a «otros», aunque la umask sea abierta', async () => {
    setUmask(0o000);
    const path = freshPath();
    const server = createServer();
    servers.push(server);
    let modeWhenListening = -1;
    server.once('listening', () => {
      modeWhenListening = statSync(path).mode & PERMISSION_BITS;
    });

    await listenOnPrivateSocket(server, path);

    const OTHERS_BITS = 0o007;
    expect(modeWhenListening & OTHERS_BITS).toBe(0);
    expect(modeWhenListening).toBe(TOTP_GENERATOR_SOCKET_MODE);
  });

  it('restaura la umask del proceso al terminar', async () => {
    setUmask(0o022);

    await open(freshPath());

    const current = setUmask(0o077);
    setUmask(current);
    expect(current).toBe(0o022);
  });

  it('borra un socket (o archivo) viejo de una corrida anterior antes de escuchar', async () => {
    const path = freshPath();
    writeFileSync(path, 'resto de una corrida anterior');

    await open(path);

    expect(statSync(path).isSocket()).toBe(true);
  });
});
