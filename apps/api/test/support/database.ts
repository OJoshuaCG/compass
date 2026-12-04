import { randomUUID } from 'node:crypto';

import { bootstrapRoles, migrate } from '@iam/db';
import { Client, Pool } from 'pg';

import {
  APP_PASSWORD,
  INBOUND_WORKER_PASSWORD,
  MIGRATOR_PASSWORD,
  TOTP_GENERATOR_PASSWORD,
} from '../global-setup.js';

export interface TestDatabase {
  readonly adminUrl: string;
  readonly appUrl: string;
  /** Pool con el rol de la aplicación (sin BYPASSRLS), el que usa el código bajo prueba. */
  readonly appPool: Pool;
  /** Pool pequeño y separado para `UnitOfWork.runIndependent` (nunca compite con `appPool`). */
  readonly independentPool: Pool;
  /** Conexión de administrador, solo para sembrar datos y para inspeccionar lo almacenado. */
  admin: Client;
  seedOrganization(slug: string): Promise<string>;
  close(): Promise<void>;
}

function withCredentials(base: string, user: string, password: string, database: string): string {
  const url = new URL(base);
  url.username = user;
  url.password = password;
  url.pathname = `/${database}`;
  return url.toString();
}

/** Crea una base nueva, la migra como `iam_migrator` (igual que producción) y abre los pools. */
export async function createTestDatabase(clusterAdminUrl: string): Promise<TestDatabase> {
  // El prefijo de la corrida permite a `global-setup.ts` borrar solo las bases de esta corrida.
  const name = `t_${process.env.TEST_RUN_ID ?? 'local'}_${randomUUID().replaceAll('-', '')}`;
  const root = new Client({ connectionString: clusterAdminUrl });
  await root.connect();
  await root.query(`create database ${name}`);
  await root.end();

  const cluster = new URL(clusterAdminUrl);
  const adminUrl = withCredentials(clusterAdminUrl, cluster.username, cluster.password, name);
  await bootstrapRoles({ connectionString: adminUrl });
  await migrate({
    connectionString: withCredentials(clusterAdminUrl, 'iam_migrator', MIGRATOR_PASSWORD, name),
  });

  const appUrl = withCredentials(clusterAdminUrl, 'iam_app', APP_PASSWORD, name);
  const appPool = new Pool({ connectionString: appUrl, max: 8 });
  const independentPool = new Pool({ connectionString: appUrl, max: 2 });
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();

  return {
    adminUrl,
    appUrl,
    appPool,
    independentPool,
    admin,
    async seedOrganization(slug: string): Promise<string> {
      const result = await admin.query<{ id: string }>(
        'insert into organizations (name, slug) values ($1, $2) returning id',
        [`Org ${slug}`, slug],
      );
      const id = result.rows[0]?.id;
      if (id === undefined) throw new Error('seed failed');
      return id;
    },
    async close(): Promise<void> {
      await appPool.end();
      await independentPool.end();
      await admin.end();
    },
  };
}

/**
 * Pool con el rol `iam_inbound_worker` (sin BYPASSRLS), el mismo que usará el proceso de sondeo. El login
 * del rol se habilita una sola vez para todo el clúster en `global-setup.ts`. Es una función aparte y no
 * parte de `createTestDatabase` para que solo lo pague el test que de verdad lo necesita.
 */
export function openInboundWorkerPool(db: TestDatabase): Pool {
  const url = new URL(db.adminUrl);
  url.username = 'iam_inbound_worker';
  url.password = INBOUND_WORKER_PASSWORD;
  return new Pool({ connectionString: url.toString(), max: 4 });
}

/**
 * Pool con el rol `iam_totp_generator` (solo lectura, sin BYPASSRLS), el mismo que usa el proceso generador de
 * códigos TOTP (COD-4). Igual que el del worker: el login se habilita una sola vez en `global-setup.ts`.
 */
export function openTotpGeneratorPool(db: TestDatabase): Pool {
  const url = new URL(db.adminUrl);
  url.username = 'iam_totp_generator';
  url.password = TOTP_GENERATOR_PASSWORD;
  return new Pool({ connectionString: url.toString(), max: 4 });
}

/**
 * Pool con el rol de operaciones (`iam_migrator`), el que usa el comando `signing-keys` para rotar y retirar
 * claves de firma con actor propio: a `iam_app` no se le conceden esas funciones (migración 0055).
 */
export function openOperatorPool(db: TestDatabase): Pool {
  const url = new URL(db.adminUrl);
  url.username = 'iam_migrator';
  url.password = MIGRATOR_PASSWORD;
  return new Pool({ connectionString: url.toString(), max: 2 });
}
