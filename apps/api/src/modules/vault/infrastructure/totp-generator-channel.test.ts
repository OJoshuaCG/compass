/**
 * SENSIBLE (ruta protegida: generación de secretos). Esta prueba la debe revisar una persona.
 * El canal entre la API y el proceso generador de códigos TOTP (COD-4, ADR 0053), con un socket Unix real: solo
 * viaja una referencia, solo vuelve el código, el servidor rechaza lo que no es una petición válida y el cliente
 * FALLA CERRADO ante cualquier respuesta que no sea exactamente la esperada.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { DomainError, asOrganizationId, err, ok } from '../../../shared/kernel/index.js';
import type { Result } from '../../../shared/kernel/index.js';
import type { ScopeContext, TenantScope } from '../../organization/index.js';
import type { TotpCodeSource } from '../application/ports/totp-code-source.js';
import { RemoteTotpCodeSource } from './remote-totp-code-source.js';
import { createTotpGeneratorListener } from './totp-generator-server.js';
import type { TotpGeneratorOutcome } from './totp-generator-server.js';

const ORGANIZATION_ID = asOrganizationId('0198dddd-0000-7000-8000-000000000001');
const CREDENTIAL_ID = '0198bbbb-0000-7000-8000-000000000001';
const NOW = new Date('2026-03-04T16:00:10.000Z');
const SECRET_CANARY = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const TIMEOUT_MS = 400;

const directories: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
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

function socketPath(): string {
  const directory = mkdtempSync(join(tmpdir(), 'totp-gen-'));
  directories.push(directory);
  return join(directory, 'generator.sock');
}

async function listen(server: Server, path: string): Promise<void> {
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, resolve);
  });
}

/** Un generador real sobre un socket, con la organización y el resultado que se le diga. */
async function startGenerator(
  codes: TotpCodeSource,
  options: { clock?: Date } = {},
): Promise<{ path: string; scopes: ScopeContext[]; outcomes: TotpGeneratorOutcome[] }> {
  const path = socketPath();
  const scopes: ScopeContext[] = [];
  const outcomes: TotpGeneratorOutcome[] = [];
  const scope = {
    runAs: <T>(context: ScopeContext, fn: () => Promise<T>) => {
      scopes.push(context);
      return fn();
    },
  } as unknown as TenantScope;
  const server = createServer(
    createTotpGeneratorListener({
      scope,
      codes,
      clock: { now: () => options.clock ?? NOW },
      observe: (outcome) => outcomes.push(outcome),
    }),
  );
  await listen(server, path);
  return { path, scopes, outcomes };
}

const issuing = (code = '123456'): TotpCodeSource => ({
  codeAt: () => Promise.resolve(ok(code)),
});

const client = (path: string) =>
  new RemoteTotpCodeSource({ socketPath: path, timeoutMs: TIMEOUT_MS });
const ask = (path: string, at: Date = NOW) =>
  client(path).codeAt({ organizationId: ORGANIZATION_ID, credentialId: CREDENTIAL_ID, at });

/** Petición cruda al socket, para probar lo que el cliente nunca enviaría. */
function raw(
  path: string,
  options: { method?: string; url?: string; body?: string },
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      { socketPath: path, method: options.method ?? 'POST', path: options.url ?? '/code' },
      (incoming) => {
        const chunks: Buffer[] = [];
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
        incoming.on('end', () => {
          resolve({
            status: incoming.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    outgoing.on('error', reject);
    outgoing.end(options.body);
  });
}

const validBody = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    organizationId: ORGANIZATION_ID,
    credentialId: CREDENTIAL_ID,
    at: NOW.toISOString(),
    ...overrides,
  });

describe('el canal entre la API y el generador', () => {
  it('entrega el código y fija la organización de la petición como contexto de la transacción', async () => {
    const generator = await startGenerator(issuing('654321'));

    const result = await ask(generator.path);

    expect(result).toEqual({ ok: true, value: '654321' });
    expect(generator.scopes).toEqual([
      { organizationId: ORGANIZATION_ID, actorId: null, requestId: 'totp-generator' },
    ]);
    expect(generator.outcomes).toEqual(['issued']);
  });

  it('solo pide al caso de uso lo que viaja: organización, credencial e instante', async () => {
    const codeAt = vi.fn(() => Promise.resolve(ok('111111')));
    const generator = await startGenerator({ codeAt });

    await ask(generator.path);

    expect(codeAt).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      credentialId: CREDENTIAL_ID,
      at: NOW,
    });
  });

  // SENSIBLE (revisión humana): la respuesta es solo `{ code }`; nada de la semilla ni de errores internos.
  it('responde únicamente {code} y nunca nada más, ni siquiera si el caso de uso devolviera más', async () => {
    const leaky = {
      codeAt: () => Promise.resolve(ok('123456')),
      secret: SECRET_CANARY,
    } as unknown as TotpCodeSource;
    const generator = await startGenerator(leaky);

    const response = await raw(generator.path, { body: validBody() });

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ code: '123456' });
    expect(response.body).not.toContain(SECRET_CANARY);
  });
});

describe('el servidor rechaza lo que no es una petición válida', () => {
  it.each([
    ['un método distinto de POST', { method: 'GET' }, 405],
    ['una ruta distinta de /code', { url: '/otra', body: validBody() }, 405],
    ['un cuerpo que no es JSON', { body: '{no es json' }, 400],
    ['un cuerpo vacío', { body: '' }, 400],
    ['una organización que no es un UUID', { body: validBody({ organizationId: 'org-1' }) }, 400],
    [
      'una credencial que no es un UUID',
      { body: validBody({ credentialId: '1; drop table' }) },
      400,
    ],
    ['un instante que no es una fecha', { body: validBody({ at: 'mañana' }) }, 400],
    ['un campo faltante', { body: JSON.stringify({ organizationId: ORGANIZATION_ID }) }, 400],
  ] as const)('%s', async (_name, request, status) => {
    const codeAt = vi.fn(() => Promise.resolve(ok('123456')));
    const generator = await startGenerator({ codeAt });

    const response = await raw(generator.path, request);

    expect(response.status).toBe(status);
    expect(codeAt).not.toHaveBeenCalled();
    expect(response.body).not.toContain('123456');
  });

  it('rechaza un cuerpo demasiado grande sin leerlo entero', async () => {
    const codeAt = vi.fn(() => Promise.resolve(ok('123456')));
    const generator = await startGenerator({ codeAt });

    const response = await raw(generator.path, { body: 'x'.repeat(5000) });

    expect(response.status).toBe(413);
    expect(codeAt).not.toHaveBeenCalled();
  });

  // SENSIBLE (revisión humana): nadie con acceso al socket puede pedir códigos de un futuro (o pasado) lejano.
  it('rechaza un instante a más de dos minutos de su reloj, en los dos sentidos', async () => {
    const codeAt = vi.fn(() => Promise.resolve(ok('123456')));
    const generator = await startGenerator({ codeAt });

    for (const offsetMs of [3 * 60_000, -3 * 60_000, 24 * 60 * 60_000]) {
      const at = new Date(NOW.getTime() + offsetMs);
      expect((await ask(generator.path, at)).ok).toBe(false);
    }
    expect(codeAt).not.toHaveBeenCalled();
    expect(generator.outcomes).toEqual(['rejected', 'rejected', 'rejected']);
  });

  it('acepta el instante del paso siguiente (unos segundos después)', async () => {
    const generator = await startGenerator(issuing());

    const result = await ask(generator.path, new Date(NOW.getTime() + 25_000));

    expect(result.ok).toBe(true);
  });
});

describe('lo que el servidor responde cuando no puede dar el código', () => {
  it('una credencial sin factor vigente es NOT_FOUND', async () => {
    const generator = await startGenerator({
      codeAt: () => Promise.resolve(err(new DomainError('NOT_FOUND', 'Credential not found'))),
    });

    const result = await ask(generator.path);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NOT_FOUND');
    expect(generator.outcomes).toEqual(['not_found']);
  });

  it('cualquier otro error del caso de uso es «no disponible», sin su texto', async () => {
    const generator = await startGenerator({
      codeAt: () =>
        Promise.resolve(
          err(new DomainError('CRYPTO.KMS_UNAVAILABLE', `KMS caído ${SECRET_CANARY}`)),
        ),
    });

    const response = await raw(generator.path, { body: validBody() });

    expect(response.status).toBe(503);
    expect(response.body).not.toContain('KMS');
    expect(response.body).not.toContain(SECRET_CANARY);
  });

  it('una excepción inesperada es «no disponible» y no deja caer el servidor', async () => {
    let calls = 0;
    const generator = await startGenerator({
      codeAt: () => {
        calls += 1;
        if (calls === 1) throw new Error(`falló con ${SECRET_CANARY}`);
        return Promise.resolve(ok('222222'));
      },
    });

    const first = await raw(generator.path, { body: validBody() });
    const second = await ask(generator.path);

    expect(first.status).toBe(503);
    expect(first.body).not.toContain(SECRET_CANARY);
    expect(second).toEqual({ ok: true, value: '222222' });
  });
});

describe('el cliente falla cerrado', () => {
  const UNAVAILABLE = 'CREDENTIAL.TOTP_GENERATOR_UNAVAILABLE';
  const unavailableCode = (result: Result<string, DomainError>): string | undefined =>
    result.ok ? undefined : result.error.code;

  // SENSIBLE (revisión humana): sin generador no hay código, y la API no lo genera por su cuenta.
  it('si no existe el socket (el generador no está), es «no disponible»', async () => {
    const result = await ask(join(tmpdir(), 'no-such-totp-generator.sock'));

    expect(unavailableCode(result)).toBe(UNAVAILABLE);
  });

  it('si el generador no contesta a tiempo, es «no disponible»', async () => {
    const path = socketPath();
    await listen(
      createServer(() => {
        // Nunca responde.
      }),
      path,
    );

    const startedAt = Date.now();
    const result = await ask(path);

    expect(unavailableCode(result)).toBe(UNAVAILABLE);
    expect(Date.now() - startedAt).toBeLessThan(TIMEOUT_MS * 5);
  });

  it.each([
    ['un 500', 500, '{"error":"UNAVAILABLE"}'],
    ['un 200 que no es JSON', 200, 'hola'],
    ['un 200 sin la forma esperada', 200, '{"codigo":"123456"}'],
    ['un 200 con un código que no son dígitos', 200, '{"code":"abc123"}'],
    ['un 200 con un código demasiado largo', 200, '{"code":"123456789"}'],
    ['un 404 de una ruta y no de la credencial', 404, '{"error":"ROUTE"}'],
    ['un 404 sin forma', 404, 'nada'],
  ])('ante %s responde «no disponible»', async (_name, status, body) => {
    const path = socketPath();
    await listen(
      createServer((_request, response) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(body);
      }),
      path,
    );

    const result = await ask(path);

    expect(unavailableCode(result)).toBe(UNAVAILABLE);
  });

  it('una respuesta enorme no es del generador: «no disponible»', async () => {
    const path = socketPath();
    await listen(
      createServer((_request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('x'.repeat(100_000));
      }),
      path,
    );

    const result = await ask(path);

    expect(unavailableCode(result)).toBe(UNAVAILABLE);
  });
});
