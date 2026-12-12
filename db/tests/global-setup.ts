import { randomUUID } from 'node:crypto';

import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { Client } from 'pg';
import type { TestProject } from 'vitest/node';
import { bootstrapRoles } from '../src/index.js';

const PASSWORDS = {
  iam_migrator: 'migrator-test-pw',
  iam_app: 'app-test-pw',
  iam_inbound_worker: 'inbound-worker-test-pw',
  iam_totp_generator: 'totp-generator-test-pw',
} as const;

declare module 'vitest' {
  export interface ProvidedContext {
    adminUrl: string;
  }
}

/**
 * Conexiones del contenedor de pruebas. El valor por defecto de PostgreSQL (100) no alcanza cuando
 * los archivos corren en paralelo: las dos pruebas de latencia de auditoría abren 50 conexiones cada
 * una y, sumadas a las demás, fallaban con «too many clients already» sin medir latencia alguna.
 */
const TEST_MAX_CONNECTIONS = 300;

/** Variable con la URL de administración de un PostgreSQL ya levantado (ver README, «Pruebas»). */
const REUSABLE_SERVER_URL_VARIABLE = 'TEST_DATABASE_ADMIN_URL';

/** Proyecto de Vitest de las pruebas de latencia de la auditoría (ADR 0023). */
const LATENCY_PROJECT_NAME = 'latency';

/** Servidor que levanta `pnpm test:db:start`; si responde, las pruebas lo usan sin configurar nada. */
const DEFAULT_REUSABLE_SERVER_URL = 'postgres://test:test@127.0.0.1:55432/postgres';
const REUSABLE_SERVER_PROBE_TIMEOUT_MS = 1000;

async function findReusableServerUrl(): Promise<string | undefined> {
  const configuredUrl = process.env[REUSABLE_SERVER_URL_VARIABLE];
  if (configuredUrl) return configuredUrl;
  const probe = new Client({
    connectionString: DEFAULT_REUSABLE_SERVER_URL,
    connectionTimeoutMillis: REUSABLE_SERVER_PROBE_TIMEOUT_MS,
  });
  try {
    await probe.connect();
  } catch {
    // Que no responda es el caso normal (nadie lo levantó): se usa un contenedor desechable.
    return undefined;
  }
  await probe.end();
  return DEFAULT_REUSABLE_SERVER_URL;
}

/**
 * Las bases `t_*` de una corrida cancelada nadie las borra. Una corrida normal dura minutos, así
 * que pasada esta edad una base de pruebas ya es basura y no la de otra corrida en paralelo.
 */
const STALE_DATABASE_AGE = '1 hour';

/** Candado que serializa la preparación cuando `db` y `api` comparten el mismo servidor. */
const SETUP_ADVISORY_LOCK_KEY = 20_260_202;

/**
 * Sin fsync ni escritura de páginas completas: la base de pruebas es desechable y no hay que
 * sobrevivir a una caída. Las pruebas de latencia de la auditoría NO lo usan: miden el tiempo de
 * bloqueo y un commit sin fsync lo escondería.
 */
const FAST_POSTGRES_SETTINGS = ['fsync=off', 'synchronous_commit=off', 'full_page_writes=off'];

// En PostgreSQL 18 la imagen guarda los datos bajo /var/lib/postgresql; en memoria no toca disco.
const POSTGRES_DATA_MOUNT = '/var/lib/postgresql';

interface TestCluster {
  adminUrl: string;
  /** Libera lo que esta corrida creó: detiene su contenedor o borra sus bases en el servidor ajeno. */
  release: () => Promise<void>;
}

async function startDisposableCluster(isDurabilityRequired: boolean): Promise<TestCluster> {
  const settings = [`max_connections=${String(TEST_MAX_CONNECTIONS)}`];
  let container = new PostgreSqlContainer('postgres:18-alpine');
  if (!isDurabilityRequired) {
    settings.push(...FAST_POSTGRES_SETTINGS);
    container = container.withTmpFs({ [POSTGRES_DATA_MOUNT]: 'rw' });
  }
  const started = await container
    .withCommand(settings.flatMap((setting) => ['-c', setting]))
    .start();
  return {
    adminUrl: started.getConnectionUri(),
    release: async () => {
      await started.stop();
    },
  };
}

function useReusableCluster(adminUrl: string, runId: string): TestCluster {
  return {
    adminUrl,
    release: async () => {
      const admin = new Client({ connectionString: adminUrl });
      await admin.connect();
      try {
        await dropDatabasesWithPrefix(admin, `t_${runId}_`);
      } finally {
        await admin.end();
      }
    },
  };
}

async function dropDatabasesWithPrefix(admin: Client, prefix: string): Promise<void> {
  const { rows } = await admin.query<{ datname: string }>(
    'select datname from pg_database where starts_with(datname, $1)',
    [prefix],
  );
  for (const { datname } of rows) {
    await admin.query(`drop database if exists "${datname}" with (force)`);
  }
}

async function dropStaleTestDatabases(admin: Client): Promise<void> {
  // La fecha de creación de una base es la de su archivo PG_VERSION; requiere superusuario.
  const { rows } = await admin.query<{ datname: string }>(
    `select datname from pg_database
      where starts_with(datname, 't_')
        and (pg_stat_file('base/' || oid || '/PG_VERSION', true)).modification
            < now() - $1::interval`,
    [STALE_DATABASE_AGE],
  );
  for (const { datname } of rows) {
    await admin.query(`drop database if exists "${datname}" with (force)`);
  }
}

async function provisionRoles(adminUrl: string): Promise<void> {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query('select pg_advisory_lock($1)', [SETUP_ADVISORY_LOCK_KEY]);
    await dropStaleTestDatabases(admin);
    await bootstrapRoles({ connectionString: adminUrl });
    for (const [role, password] of Object.entries(PASSWORDS)) {
      await admin.query(`alter role ${role} login password '${password}'`);
    }
  } finally {
    await admin.end();
  }
}

/**
 * Un servidor para toda la ejecución. Los roles son del clúster: se crean aquí una sola vez
 * (archivos en paralelo competirían por `create role`); cada archivo de prueba crea su base.
 *
 * Con `TEST_DATABASE_ADMIN_URL` usa un PostgreSQL ya levantado en vez de arrancar un contenedor por
 * corrida; el nombre de cada base lleva el `TEST_RUN_ID` de la corrida (los procesos de prueba lo
 * heredan) para borrar solo las suyas al terminar. La latencia de auditoría siempre usa su propio
 * contenedor con durabilidad completa.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  // Un identificador por proceso, no por proyecto: desde la raíz varios proyectos comparten proceso
  // y sus archivos heredan el mismo valor; si cada setup lo reescribiera, las bases de un proyecto
  // quedarían con el prefijo de otro y nadie las borraría.
  process.env.TEST_RUN_ID ??= randomUUID().replaceAll('-', '').slice(0, 12);
  const runId = process.env.TEST_RUN_ID;
  const isLatencyRun = project.name === LATENCY_PROJECT_NAME;
  const reusableUrl = isLatencyRun ? undefined : await findReusableServerUrl();
  const cluster = reusableUrl
    ? useReusableCluster(reusableUrl, runId)
    : await startDisposableCluster(isLatencyRun);
  await provisionRoles(cluster.adminUrl);
  project.provide('adminUrl', cluster.adminUrl);
  return cluster.release;
}
