/**
 * Verificación diaria del ancla externa de la auditoría (ADR 0042, antigua tarea H1). Compara los manifiestos
 * del bucket inmutable con la base: que el evento anclado sigue existiendo con su hash, que la cadena no
 * retrocede, que los manifiestos se encadenan sin saltos ni repetidos y que el registro local coincide con el
 * bucket. Se programa una vez al día después de `anchor-audit` (ver `docs/runbooks/verify-audit-anchors.md`).
 * Solo lee. Usa el rol de la aplicación (`iam_app`) para la base y una credencial del bucket de SOLO LECTURA,
 * distinta de la que publica. Imprime solo conteos, identificadores opacos de organización, códigos de
 * hallazgo y números de manifiesto; nunca hashes, claves del bucket ni la credencial.
 * Sale con código 1 si hay algún hallazgo o alguna organización no se pudo verificar.
 */
import { Pool } from 'pg';
import { z } from 'zod';

import {
  PgAuditAnchorSource,
  S3AuditAnchorArchive,
  VerifyAuditAnchors,
} from './modules/audit/index.js';
import { PgOrganizationLister } from './modules/maintenance/index.js';
import { PgTenantScope, PgUnitOfWork } from './modules/organization/index.js';
import { AsyncLocalRequestContext } from './shared/infrastructure/async-local-request-context.js';
import { SystemClock } from './shared/infrastructure/system-clock.js';
import { UuidV7Generator } from './shared/infrastructure/uuid-v7-generator.js';

const inputSchema = z.object({
  DATABASE_URL: z.string().min(1),
  AUDIT_ANCHOR_S3_ENDPOINT: z.url(),
  AUDIT_ANCHOR_S3_REGION: z.string().min(1),
  AUDIT_ANCHOR_S3_BUCKET: z.string().min(1),
  // Credencial propia de solo lectura: NO es `AUDIT_ANCHOR_S3_ACCESS_KEY_ID`, que solo puede escribir.
  AUDIT_ANCHOR_VERIFY_S3_ACCESS_KEY_ID: z.string().min(1),
  AUDIT_ANCHOR_VERIFY_S3_SECRET_ACCESS_KEY: z.string().min(1),
});
const parsed = inputSchema.safeParse(process.env);
if (!parsed.success) {
  // Solo los nombres de las variables: nunca sus valores, que incluyen la credencial del bucket.
  const invalidNames = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
  throw new Error(`Missing or invalid environment: ${invalidNames.join(', ')}`);
}
const environment = parsed.data;

const pool = new Pool({ connectionString: environment.DATABASE_URL, max: 2 });
const independentPool = new Pool({ connectionString: environment.DATABASE_URL, max: 1 });
try {
  const requestContext = new AsyncLocalRequestContext();
  const uow = new PgUnitOfWork(pool, requestContext, independentPool);
  const summary = await new VerifyAuditAnchors({
    organizations: new PgOrganizationLister(pool),
    archive: new S3AuditAnchorArchive({
      endpoint: environment.AUDIT_ANCHOR_S3_ENDPOINT,
      region: environment.AUDIT_ANCHOR_S3_REGION,
      bucket: environment.AUDIT_ANCHOR_S3_BUCKET,
      accessKeyId: environment.AUDIT_ANCHOR_VERIFY_S3_ACCESS_KEY_ID,
      secretAccessKey: environment.AUDIT_ANCHOR_VERIFY_S3_SECRET_ACCESS_KEY,
    }),
    source: new PgAuditAnchorSource(uow),
    scope: new PgTenantScope(requestContext, uow),
    ids: new UuidV7Generator(),
    clock: new SystemClock(),
  }).execute();

  process.stdout.write(
    `Organizaciones: ${String(summary.organizations)}; verificadas: ${String(summary.verified)}; sin ancla todavía: ${String(summary.neverAnchored)}; manifiestos huérfanos tolerados: ${String(summary.toleratedOrphans)}; hallazgos: ${String(summary.findings.length)}; organizaciones sin verificar: ${String(summary.failedOrganizations.length)}\n`,
  );
  for (const finding of summary.findings) {
    const manifest =
      finding.manifestNumber === null ? '' : ` (manifiesto ${String(finding.manifestNumber)})`;
    process.stderr.write(
      `Hallazgo en la organización ${finding.organizationId}: ${finding.code}${manifest}\n`,
    );
  }
  for (const failure of summary.failedOrganizations) {
    process.stderr.write(
      `No se pudo verificar la organización ${failure.organizationId}: ${failure.reason}\n`,
    );
  }
  if (summary.archiveListingFailure !== null) {
    process.stderr.write(
      `No se pudo listar las organizaciones del bucket: ${summary.archiveListingFailure}\n`,
    );
  }
  if (
    summary.findings.length > 0 ||
    summary.failedOrganizations.length > 0 ||
    summary.archiveListingFailure !== null
  ) {
    process.exitCode = 1;
  }
} finally {
  await pool.end();
  await independentPool.end();
}
