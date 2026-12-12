/**
 * Proceso generador de códigos TOTP (COD-4, ADR 0053): el único que descifra la semilla de un segundo factor para
 * EMITIR códigos. La API le pide «dame el código de esta credencial» por un socket Unix local; él responde solo
 * el código. Es un servicio en escucha (un contenedor propio), no un comando periódico.
 *
 * Usa el rol `iam_totp_generator` (solo lectura, sin BYPASSRLS, migración 0051) y su configuración propia: no
 * comparte variables con la API. Escribe en el registro únicamente conteos; nunca una petición, una semilla ni un
 * texto de error. Código de salida: 0 al apagarse por señal, 1 si la configuración, la base, el KMS o el socket
 * impidieron arrancar.
 */
import { rm } from 'node:fs/promises';
import { createServer } from 'node:http';

import { Pool } from 'pg';

import { assertTotpGeneratorRole } from './app/assert-totp-generator-role.js';
import { loadTotpGeneratorConfig } from './app/totp-generator-config.js';
import { createKeyManagement, verifyKeyManagementAccess } from './app/key-management.js';
import {
  DataKeyResolver,
  DekCache,
  NodeCryptoPrimitives,
  ReadOnlyDataKeyRepository,
  SecretCipher,
} from './modules/crypto/index.js';
import { PgTenantScope, PgUnitOfWork } from './modules/organization/index.js';
import {
  GenerateTotpCode,
  OtplibTotpGenerator,
  PgTotpSecretReader,
  createTotpGeneratorListener,
  listenOnPrivateSocket,
} from './modules/vault/index.js';
import type { TotpGeneratorOutcome } from './modules/vault/index.js';
import { AsyncLocalRequestContext } from './shared/infrastructure/async-local-request-context.js';
import { SystemClock } from './shared/infrastructure/system-clock.js';

const STATS_INTERVAL_MS = 60_000;

/**
 * Un error de una conexión inactiva del pool se emite como evento; sin escucha, Node lo trata como excepción
 * no capturada e imprime la traza (con datos de conexión) fuera del control de salida de este proceso.
 */
const ignorePoolError = (): void => undefined;

let pool: Pool | undefined;
let independentPool: Pool | undefined;
let keys: DataKeyResolver | undefined;
let socketPath: string | undefined;

async function shutdown(server: { close(callback: () => void): void }): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  keys?.clearCache();
  for (const toClose of [pool, independentPool]) {
    try {
      await toClose?.end();
    } catch {
      // Cerrar es lo último: un fallo aquí no debe impedir el cierre siguiente.
    }
  }
  if (socketPath !== undefined) await rm(socketPath, { force: true });
}

try {
  // Dentro del `try` para que una configuración inválida, el archivo de claves o el KMS salgan por el mismo
  // camino controlado: mensaje de una línea y código 1, nunca una traza.
  const config = loadTotpGeneratorConfig(process.env);
  socketPath = config.TOTP_GENERATOR_SOCKET_PATH;
  pool = new Pool({
    connectionString: config.DATABASE_URL_TOTP_GENERATOR,
    max: config.TOTP_GENERATOR_DB_POOL_SIZE,
  });
  independentPool = new Pool({ connectionString: config.DATABASE_URL_TOTP_GENERATOR, max: 1 });
  pool.on('error', ignorePoolError);
  independentPool.on('error', ignorePoolError);
  // Con otro rol el aislamiento de lectura (migración 0051) no aplicaría y nada lo avisaría.
  await assertTotpGeneratorRole(pool);

  const clock = new SystemClock();
  const requestContext = new AsyncLocalRequestContext();
  const uow = new PgUnitOfWork(pool, requestContext, independentPool);
  const scope = new PgTenantScope(requestContext, uow);
  const kms = createKeyManagement(config);
  await verifyKeyManagementAccess(kms);
  const resolver = new DataKeyResolver({
    // Este proceso nunca crea una DEK: si no hay una activa, falla antes de llegar al KMS.
    repository: new ReadOnlyDataKeyRepository(uow),
    kms,
    cache: new DekCache({ clock }),
    clock,
    independently: <T>(fn: () => Promise<T>): Promise<T> => uow.runIndependent(fn),
  });
  keys = resolver;
  const cipher = new SecretCipher({ keys: resolver, primitives: new NodeCryptoPrimitives() });

  const counts: Record<TotpGeneratorOutcome, number> = {
    issued: 0,
    rejected: 0,
    not_found: 0,
    unavailable: 0,
    bad_route: 0,
  };
  const server = createServer(
    createTotpGeneratorListener({
      scope,
      codes: new GenerateTotpCode({
        secrets: new PgTotpSecretReader(uow),
        cipher,
        generator: new OtplibTotpGenerator(),
      }),
      clock,
      observe: (outcome) => {
        counts[outcome] += 1;
      },
    }),
  );
  // Solo la API y este proceso (mismo grupo en el volumen compartido) pueden abrir el socket: se crea con modo 0660
  // desde el primer instante y se borra uno viejo de una corrida anterior.
  await listenOnPrivateSocket(server, socketPath);
  process.stdout.write('Generador de códigos TOTP escuchando\n');

  // Solo conteos, una línea por minuto, para ver que el servicio vive y cuánto trabaja.
  const timer = setInterval(() => {
    process.stdout.write(`${JSON.stringify({ event: 'totp-generator.stats', ...counts })}\n`);
  }, STATS_INTERVAL_MS);
  timer.unref();

  const stop = (): void => {
    clearInterval(timer);
    void shutdown(server).then(() => process.exit(0));
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
} catch (error) {
  // La validación de la configuración solo nombra claves y tipos de falla, nunca valores: es seguro mostrarla.
  // Cualquier otro mensaje podría arrastrar conexión, rutas o texto del servidor.
  const isConfigurationError =
    error instanceof Error && error.message.startsWith('Invalid configuration:');
  process.stderr.write(
    isConfigurationError ? `${error.message}\n` : 'El generador de códigos TOTP no pudo arrancar\n',
  );
  keys?.clearCache();
  for (const toClose of [pool, independentPool]) {
    try {
      await toClose?.end();
    } catch {
      // Ya se va a salir con error: no tapar el motivo.
    }
  }
  process.exitCode = 1;
}
