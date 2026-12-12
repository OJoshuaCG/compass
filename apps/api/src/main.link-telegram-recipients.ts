/**
 * Vincula los chats de Telegram de quienes van a recibir los avisos de seguridad (COD-25, ADR 0047): consulta al
 * bot de seguridad de cada organización donde alguien espera su código y vincula el chat de quien mandó
 * `/start <código>`. Se programa desde el cron del anfitrión (propuesta: cada minuto; ver
 * `docs/runbooks/telegram-recipient-linking.md`); no es un servicio en escucha ni abre ninguna ruta pública. Al final
 * desvincula, con rastro en la auditoría, a quien dejó de tener el permiso `alerts.security.manage` por un cambio de
 * roles (COD-27).
 * Usa el rol de la aplicación (`iam_app`): el aislamiento por filas sigue vigente. Imprime solo conteos; sale con
 * código 1 si alguna organización falló.
 */
import { lookup } from 'node:dns/promises';

import { Pool } from 'pg';

import { loadConfig } from './app/config.js';
import { createKeyManagement } from './app/key-management.js';
import { RecordAuditEvent, PgAuditEventRepository } from './modules/audit/index.js';
import {
  DataKeyResolver,
  DekCache,
  NodeCryptoPrimitives,
  PgDataKeyRepository,
  SecretCipher,
} from './modules/crypto/index.js';
import {
  AccessSecurityAlertPermission,
  GuardedHttpsClient,
  LinkTelegramRecipients,
  PgAlertRecipientStore,
  PgIntegrationRepository,
  ReleaseRecipientsWithoutPermission,
  TelegramBotSender,
  TelegramUpdatesClient,
  createNodeHttpsTransport,
} from './modules/integrations/index.js';
import { PgRoleRepository } from './modules/access/index.js';
import { NetworkGuard } from './modules/inbound-codes/index.js';
import { PgOrganizationLister } from './modules/maintenance/index.js';
import { PgTenantScope, PgUnitOfWork } from './modules/organization/index.js';
import { AsyncLocalRequestContext } from './shared/infrastructure/async-local-request-context.js';
import { SystemClock } from './shared/infrastructure/system-clock.js';
import { UuidV7Generator } from './shared/infrastructure/uuid-v7-generator.js';

const config = loadConfig(process.env);
if (config.DATABASE_URL === undefined) {
  throw new Error('Missing or invalid environment: DATABASE_URL');
}

const pool = new Pool({ connectionString: config.DATABASE_URL, max: 2 });
const independentPool = new Pool({ connectionString: config.DATABASE_URL, max: 1 });
const clock = new SystemClock();
const ids = new UuidV7Generator();
const requestContext = new AsyncLocalRequestContext();
const uow = new PgUnitOfWork(pool, requestContext, independentPool);
const primitives = new NodeCryptoPrimitives();
const keys = new DataKeyResolver({
  repository: new PgDataKeyRepository(uow),
  kms: createKeyManagement(config),
  cache: new DekCache({ clock }),
  clock,
  independently: <T>(fn: () => Promise<T>): Promise<T> => uow.runIndependent(fn),
});

try {
  // Telegram es un host público fijo: el guardia de red no lleva excepciones de redes privadas.
  const httpsClient = new GuardedHttpsClient(
    new NetworkGuard(async (host) => {
      const records = await lookup(host, { all: true });
      return records.map((record) => record.address);
    }),
    createNodeHttpsTransport(),
  );

  const scope = new PgTenantScope(requestContext, uow);
  const organizations = new PgOrganizationLister(pool);
  const audit = new RecordAuditEvent({
    repository: new PgAuditEventRepository(uow),
    context: requestContext,
    ids,
  });
  const summary = await new LinkTelegramRecipients({
    organizations,
    scope,
    recipients: new PgAlertRecipientStore(uow),
    integrations: new PgIntegrationRepository(uow),
    cipher: new SecretCipher({ keys, primitives }),
    primitives,
    updates: new TelegramUpdatesClient(httpsClient),
    sender: new TelegramBotSender(httpsClient),
    audit,
    ids,
    clock,
  }).execute();

  process.stdout.write(
    `Organizaciones: ${String(summary.organizations)}; consultadas: ${String(summary.polled)}; chats vinculados: ${String(summary.linked)}; organizaciones con fallo: ${String(summary.failedOrganizations.length)}\n`,
  );
  for (const failure of summary.failedOrganizations) {
    process.stderr.write(`Falló la organización ${failure.organizationId}: ${failure.reason}\n`);
  }
  if (summary.failedOrganizations.length > 0) process.exitCode = 1;

  // Después de vincular, se desvincula a quien dejó de tener el permiso por un cambio de roles (COD-27). Va aparte para
  // que un fallo de uno no impida el otro.
  const released = await new ReleaseRecipientsWithoutPermission({
    organizations,
    scope,
    recipients: new PgAlertRecipientStore(uow),
    permission: new AccessSecurityAlertPermission(new PgRoleRepository(uow)),
    audit,
    ids,
  }).execute();
  process.stdout.write(
    `Personas desvinculadas por perder el permiso: ${String(released.released)}; organizaciones con fallo: ${String(released.failedOrganizations.length)}\n`,
  );
  for (const failure of released.failedOrganizations) {
    process.stderr.write(`Falló la organización ${failure.organizationId}: ${failure.reason}\n`);
  }
  if (released.failedOrganizations.length > 0) process.exitCode = 1;
} finally {
  // Las DEK en memoria se borran también si el trabajo lanzó una excepción.
  keys.clearCache();
  await pool.end();
  await independentPool.end();
}
