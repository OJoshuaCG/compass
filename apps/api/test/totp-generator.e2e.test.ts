/**
 * SENSIBLE (ruta protegida: generación de secretos). Esta prueba la debe revisar una persona.
 * COD-4, ADR 0053, de punta a punta con PostgreSQL real: la API pide los códigos TOTP a un proceso generador aparte,
 * que descifra la semilla con SU rol de base de datos (`iam_totp_generator`) y su propio acceso al KMS, y si ese
 * proceso no está, la API falla cerrada en vez de generar el código ella.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Account, Credential, CredentialTotp, ProblemDetails, TotpCode } from '@iam/contracts';
import { generateSync } from 'otplib';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  DataKeyResolver,
  DekCache,
  NodeCryptoPrimitives,
  ReadOnlyDataKeyRepository,
  SecretCipher,
} from '../src/modules/crypto/index.js';
import { PgTenantScope, PgUnitOfWork } from '../src/modules/organization/index.js';
import {
  GenerateTotpCode,
  OtplibTotpGenerator,
  PgTotpSecretReader,
  RemoteTotpCodeSource,
  createTotpGeneratorListener,
} from '../src/modules/vault/index.js';
import type { TotpGeneratorOutcome } from '../src/modules/vault/index.js';
import { AsyncLocalRequestContext } from '../src/shared/infrastructure/async-local-request-context.js';
import { SystemClock } from '../src/shared/infrastructure/system-clock.js';
import { openTotpGeneratorPool } from './support/database.js';
import type { TestDatabase } from './support/database.js';
import {
  STRONG_PASSWORD,
  TestClient,
  enroll,
  inviteAndOnboard,
  startEnvironment,
} from './support/e2e.js';
import type { E2eEnvironment, EnrolledSession } from './support/e2e.js';

const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const OTPAUTH_URI = `otpauth://totp/Brand:ada@brand.example?secret=${SECRET}&issuer=Brand`;
const PERIOD_SECONDS = 30;
const GENERATOR_TIMEOUT_MS = 1500;

let env: E2eEnvironment;
let orgId: string;
let owner: EnrolledSession;
let account: Account;
let socketDirectory: string;
let socketPath: string;
let generatorServer: Server;
let generatorOutcomes: TotpGeneratorOutcome[] = [];
let isGeneratorUp = false;
let generatorClose: () => Promise<void> = () => Promise.resolve();

/** Levanta el generador real: su propio pool con el rol de solo lectura, su propio contexto y el mismo KMS. */
async function startGenerator(
  db: TestDatabase,
  kms: ConstructorParameters<typeof DataKeyResolver>[0]['kms'],
) {
  const pool = openTotpGeneratorPool(db);
  const independentPool = openTotpGeneratorPool(db);
  const clock = new SystemClock();
  const requestContext = new AsyncLocalRequestContext();
  const uow = new PgUnitOfWork(pool, requestContext, independentPool);
  const resolver = new DataKeyResolver({
    repository: new ReadOnlyDataKeyRepository(uow),
    kms,
    cache: new DekCache({ clock }),
    clock,
    independently: <T>(fn: () => Promise<T>): Promise<T> => uow.runIndependent(fn),
  });
  const cipher = new SecretCipher({ keys: resolver, primitives: new NodeCryptoPrimitives() });
  generatorServer = createServer(
    createTotpGeneratorListener({
      scope: new PgTenantScope(requestContext, uow),
      codes: new GenerateTotpCode({
        secrets: new PgTotpSecretReader(uow),
        cipher,
        generator: new OtplibTotpGenerator(),
      }),
      clock,
      observe: (outcome) => generatorOutcomes.push(outcome),
    }),
  );
  await new Promise<void>((resolve, reject) => {
    generatorServer.once('error', reject);
    generatorServer.listen(socketPath, resolve);
  });
  isGeneratorUp = true;
  let isClosed = false;
  generatorClose = async () => {
    if (isClosed) return;
    isClosed = true;
    await new Promise<void>((resolve) => {
      generatorServer.close(() => {
        resolve();
      });
    });
    isGeneratorUp = false;
    resolver.clearCache();
    await pool.end();
    await independentPool.end();
  };
}

const auditRows = async (action: string, outcome?: string) =>
  (
    await env.db.admin.query<{ outcome: string; reason_code: string | null }>(
      `select outcome, reason_code from audit_events
        where organization_id = $1 and action = $2 and ($3::text is null or outcome = $3)
        order by seq`,
      [orgId, action, outcome ?? null],
    )
  ).rows;

const expectedCode = (): string =>
  generateSync({
    secret: SECRET,
    strategy: 'totp',
    digits: 6,
    period: PERIOD_SECONDS,
    epoch: Math.floor(Date.now() / 1000),
  });

const requestCode = (credentialId: string) =>
  owner.client.post<TotpCode & ProblemDetails>(`/credentials/${credentialId}/totp/code`, {});

/** Credencial con el segundo factor registrado y confirmado (la confirmación sigue pasando por la API). */
async function verifiedCredential(label: string): Promise<Credential> {
  const created = await owner.client.post<Credential>(`/accounts/${account.id}/credentials`, {
    label,
    username: 'totp-user@brand.example',
    password: 'Canary-Vault-Password-5512',
  });
  expect(created.status).toBe(201);
  expect(
    (await owner.client.post(`/credentials/${created.body.id}/totp`, { otpauthUri: OTPAUTH_URI }))
      .status,
  ).toBe(201);
  const confirmed = await owner.client.post<CredentialTotp>(
    `/credentials/${created.body.id}/totp/confirm`,
    { code: expectedCode() },
  );
  expect(confirmed.status).toBe(200);
  return created.body;
}

beforeAll(async () => {
  socketDirectory = mkdtempSync(join(tmpdir(), 'totp-gen-e2e-'));
  socketPath = join(socketDirectory, 'generator.sock');
  env = await startEnvironment(inject('adminUrl'), {
    totpCodeSource: ({ db, kms }) => {
      // El generador arranca después (necesita el KMS de la prueba); aquí solo se crea el cliente de la API.
      void startGenerator(db, kms);
      return new RemoteTotpCodeSource({ socketPath, timeoutMs: GENERATOR_TIMEOUT_MS });
    },
  });
  // Espera a que el generador esté escuchando.
  for (let attempt = 0; attempt < 100 && !isGeneratorUp; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(isGeneratorUp).toBe(true);

  const created = await env.bootstrapOrganization({
    slug: 'gen',
    rootEmail: 'root@gen.test',
    rootName: 'Ada Lovelace',
  });
  orgId = created.organizationId;
  const rootClient = new TestClient(env, '203.0.113.120');
  await rootClient.post('/auth/login', { email: 'root@gen.test', password: STRONG_PASSWORD });
  const root = await enroll(env, rootClient);
  const roles = (await root.client.get<{ data: { id: string; name: string }[] }>('/roles')).body
    .data;
  owner = await inviteAndOnboard(env, root.client, {
    email: 'owner@gen.test',
    rank: 3,
    roleIds: [roles.find((role) => role.name === 'Operator')?.id ?? ''],
  });
  const platforms = await owner.client.get<{ data: { id: string; slug: string }[] }>('/platforms');
  account = (
    await owner.client.post<Account>('/accounts', {
      platformId: platforms.body.data.find((platform) => platform.slug === 'instagram')?.id ?? '',
      displayName: 'Brand Instagram',
    })
  ).body;
});

afterAll(async () => {
  // Idempotente: la prueba de «generador caído» ya lo cerró.
  await generatorClose();
  await env.close();
  rmSync(socketDirectory, { recursive: true, force: true });
});

describe('los códigos salen del proceso generador (COD-4)', () => {
  it('la API entrega el código correcto y quien lo generó fue el proceso aparte', async () => {
    const credential = await verifiedCredential('Genera');
    generatorOutcomes = [];

    const response = await requestCode(credential.id);

    expect(response.status).toBe(200);
    expect(response.body.code).toBe(expectedCode());
    expect(generatorOutcomes).toContain('issued');
    expect(JSON.stringify(response.body)).not.toContain(SECRET);
  });

  it('deja el evento de éxito y la semilla nunca aparece en la auditoría', async () => {
    const credential = await verifiedCredential('Audita');
    await requestCode(credential.id);

    const rows = await auditRows('credential.totp_code_issued', 'success');
    expect(rows.length).toBeGreaterThan(0);
    const all = await env.db.admin.query<{ metadata: unknown }>(
      'select metadata from audit_events where organization_id = $1',
      [orgId],
    );
    expect(JSON.stringify(all.rows)).not.toContain(SECRET);
  });

  // SENSIBLE (revisión humana): el aislamiento por organización también vale para el generador.
  it('el generador no entrega el código de una credencial pidiéndolo con la organización equivocada', async () => {
    const credential = await verifiedCredential('Otra organización');
    const other = await env.bootstrapOrganization({
      slug: 'gen2',
      rootEmail: 'root@gen2.test',
      rootName: 'Grace Hopper',
    });
    const remote = new RemoteTotpCodeSource({ socketPath, timeoutMs: GENERATOR_TIMEOUT_MS });

    const result = await remote.codeAt({
      organizationId: other.organizationId as never,
      credentialId: credential.id,
      at: new Date(),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NOT_FOUND');
  });

  it('una credencial sin segundo factor es NOT_FOUND para el generador', async () => {
    const remote = new RemoteTotpCodeSource({ socketPath, timeoutMs: GENERATOR_TIMEOUT_MS });

    const result = await remote.codeAt({
      organizationId: orgId as never,
      credentialId: '0198bbbb-0000-7000-8000-00000000ffff',
      at: new Date(),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('si el generador no está, la API falla cerrada (COD-4)', () => {
  // SENSIBLE (revisión humana): sin generador no hay código, y la API no lo genera por su cuenta.
  it('responde 503 CREDENTIAL.TOTP_GENERATOR_UNAVAILABLE, deja un evento de fallo y no cuenta para el tope', async () => {
    const credential = await verifiedCredential('Generador caído');
    const successBefore = (await auditRows('credential.totp_code_issued', 'success')).length;
    await generatorClose();

    const response = await requestCode(credential.id);

    expect(response.status).toBe(503);
    expect(response.body.code).toBe('CREDENTIAL.TOTP_GENERATOR_UNAVAILABLE');
    expect(JSON.stringify(response.body)).not.toContain(SECRET);
    expect((await auditRows('credential.totp_code_issued', 'success')).length).toBe(successBefore);
    const failures = await auditRows('credential.totp_code_issued', 'failure');
    expect(failures.at(-1)?.reason_code).toBe('CREDENTIAL.TOTP_GENERATOR_UNAVAILABLE');
  });
});
