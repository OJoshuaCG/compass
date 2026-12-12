/**
 * SENSIBLE (ruta protegida: integraciones, secretos y aislamiento). Esta prueba la debe revisar una persona.
 * El recifrador de secretos de integraciones y la lectura del canal de Telegram contra PostgreSQL real con el rol de
 * la aplicación (`iam_app`, sin BYPASSRLS). Hallazgo de los jueces ciegos (PRB-6): este SQL no tenía ninguna prueba
 * propia (solo dobles en memoria), así que un cambio de versión, de cursor o de filtro habría pasado en verde.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  PgIntegrationRepository,
  PgIntegrationSecretStore,
  PgTelegramChannelStore,
} from '../src/modules/integrations/index.js';
import { formatIntegrationSecretCursor } from '../src/modules/integrations/domain/integration-secret-context.js';
import { PgUnitOfWork } from '../src/modules/organization/index.js';
import { AsyncLocalRequestContext } from '../src/shared/infrastructure/async-local-request-context.js';
import { asUserId } from '../src/shared/kernel/index.js';
import { contextFor } from './support/context.js';
import { createTestDatabase } from './support/database.js';
import type { TestDatabase } from './support/database.js';

let db: TestDatabase;
let uow: PgUnitOfWork;
let repository: PgIntegrationRepository;
let secrets: PgIntegrationSecretStore;
let channels: PgTelegramChannelStore;
const requestContext = new AsyncLocalRequestContext();

const inOrg = <T>(org: string, fn: () => Promise<T>): Promise<T> =>
  requestContext.run(contextFor(org), () => uow.run(fn));

const OLD_DEK_VERSION = 1;
const NEW_DEK_VERSION = 2;
const SECRET_VERSION = 3;
const CIPHERTEXT = new Uint8Array(16).fill(1);
const NONCE = new Uint8Array(12).fill(2);
const RESEALED_CIPHERTEXT = new Uint8Array(20).fill(7);
const RESEALED_NONCE = new Uint8Array(12).fill(6);
const CHAT_ID = '-1001234567890';
const ROTATED_AT = new Date('2026-11-03T10:00:00Z');

interface Fixture {
  readonly organization: string;
  readonly root: string;
}

beforeAll(async () => {
  db = await createTestDatabase(inject('adminUrl'));
  uow = new PgUnitOfWork(db.appPool, requestContext, db.independentPool);
  repository = new PgIntegrationRepository(uow);
  secrets = new PgIntegrationSecretStore(uow);
  channels = new PgTelegramChannelStore(uow);
});

afterAll(async () => {
  await db.close();
});

async function seedFixture(slug: string): Promise<Fixture> {
  const organization = await db.seedOrganization(slug);
  const result = await db.admin.query<{ id: string }>(
    `insert into users (organization_id, email, display_name, rank, status)
     values ($1, $2, 'Raíz', 0, 'active') returning id`,
    [organization, `root-${slug}@example.test`],
  );
  const root = result.rows[0]?.id;
  if (root === undefined) throw new Error('seed failed');
  for (const version of [OLD_DEK_VERSION, NEW_DEK_VERSION]) {
    await db.admin.query(
      "insert into data_keys (organization_id, version, wrapped_dek, kms_key_ref, status) values ($1, $2, '\\x0102', 'local/test', $3)",
      [organization, version, version === NEW_DEK_VERSION ? 'active' : 'retired'],
    );
  }
  return { organization, root };
}

/** Crea una integración activa y, si se pide, le guarda su token con la DEK indicada. */
async function seedIntegration(
  fixture: Fixture,
  options: {
    readonly kind?: 'telegram_infra' | 'telegram_security';
    readonly name?: string;
    readonly chatId?: string | null;
    readonly dekVersion?: number | null;
    readonly archive?: boolean;
  } = {},
): Promise<string> {
  return inOrg(fixture.organization, async () => {
    const created = await repository.insert({
      kind: options.kind ?? 'telegram_infra',
      name: options.name ?? 'Alertas',
      chatId: options.chatId === undefined ? CHAT_ID : options.chatId,
      createdBy: asUserId(fixture.root),
    });
    if (created === 'conflict') throw new Error('unexpected conflict');
    const dekVersion = options.dekVersion === undefined ? OLD_DEK_VERSION : options.dekVersion;
    if (dekVersion !== null) {
      await repository.putSecret({
        integrationId: created.id,
        field: 'bot_token',
        secretVersion: SECRET_VERSION,
        encrypted: { ciphertext: CIPHERTEXT, nonce: NONCE, dekVersion },
        rotatedAt: ROTATED_AT,
      });
    }
    if (options.archive === true) await repository.archive(created.id, new Date());
    return created.id;
  });
}

describe('PgIntegrationSecretStore (recifrador)', () => {
  it('devuelve solo los secretos con DEK anterior a la activa, con su texto cifrado y sus versiones', async () => {
    const fixture = await seedFixture('stores-stale');
    const stale = await seedIntegration(fixture, { name: 'Vieja', dekVersion: OLD_DEK_VERSION });
    await seedIntegration(fixture, {
      kind: 'telegram_security',
      chatId: null,
      name: 'Al día',
      dekVersion: NEW_DEK_VERSION,
    });

    const found = await inOrg(fixture.organization, () =>
      secrets.lockSecretsBelowVersion(NEW_DEK_VERSION, 10, null),
    );
    const pending = await inOrg(fixture.organization, () =>
      secrets.countSecretsBelowVersion(NEW_DEK_VERSION),
    );

    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      integrationId: stale,
      field: 'bot_token',
      secretVersion: SECRET_VERSION,
      dekVersion: OLD_DEK_VERSION,
    });
    expect([...(found[0]?.ciphertext ?? [])]).toEqual([...CIPHERTEXT]);
    expect(pending).toBe(1);
  });

  it('recorre en orden con el cursor y respeta el límite, sin repetir la ventana', async () => {
    const fixture = await seedFixture('stores-cursor');
    // El índice único permite un canal activo por tipo: el segundo y el tercero se archivan para poder crearlos.
    const first = await seedIntegration(fixture, { name: 'Uno', archive: true });
    const second = await seedIntegration(fixture, { name: 'Dos', archive: true });
    const third = await seedIntegration(fixture, { name: 'Tres' });
    const expectedOrder = [first, second, third].sort();

    const firstPage = await inOrg(fixture.organization, () =>
      secrets.lockSecretsBelowVersion(NEW_DEK_VERSION, 2, null),
    );
    const lastOfFirstPage = firstPage.at(-1);
    const cursor = formatIntegrationSecretCursor(
      lastOfFirstPage?.integrationId ?? '',
      lastOfFirstPage?.field ?? 'bot_token',
    );
    const secondPage = await inOrg(fixture.organization, () =>
      secrets.lockSecretsBelowVersion(NEW_DEK_VERSION, 2, cursor),
    );

    expect(firstPage.map((secret) => secret.integrationId)).toEqual(expectedOrder.slice(0, 2));
    expect(secondPage.map((secret) => secret.integrationId)).toEqual(expectedOrder.slice(2));
  });

  it('rechaza un cursor ilegible en vez de reiniciar el recorrido', async () => {
    const fixture = await seedFixture('stores-bad-cursor');

    await expect(
      inOrg(fixture.organization, () =>
        secrets.lockSecretsBelowVersion(NEW_DEK_VERSION, 10, 'no-es-un-cursor'),
      ),
    ).rejects.toThrow('INTEGRATION_SECRET_CURSOR_INVALID');
  });

  it('reemplaza el texto cifrado con la DEK nueva sin tocar la versión del secreto ni la fecha de rotación', async () => {
    const fixture = await seedFixture('stores-replace');
    const integrationId = await seedIntegration(fixture);

    const replaced = await inOrg(fixture.organization, () =>
      secrets.replaceSecret({
        integrationId,
        field: 'bot_token',
        expectedDekVersion: OLD_DEK_VERSION,
        expectedSecretVersion: SECRET_VERSION,
        ciphertext: RESEALED_CIPHERTEXT,
        nonce: RESEALED_NONCE,
        dekVersion: NEW_DEK_VERSION,
      }),
    );

    expect(replaced).toBe(true);
    const stored = await db.admin.query<{
      dek_version: number;
      secret_version: number;
      rotated_at: Date;
      ciphertext: Buffer;
    }>(
      'select dek_version, secret_version, rotated_at, ciphertext from integration_secrets where integration_id = $1',
      [integrationId],
    );
    expect(stored.rows[0]).toMatchObject({
      dek_version: NEW_DEK_VERSION,
      secret_version: SECRET_VERSION,
    });
    expect(stored.rows[0]?.rotated_at).toEqual(ROTATED_AT);
    expect([...(stored.rows[0]?.ciphertext ?? [])]).toEqual([...RESEALED_CIPHERTEXT]);
  });

  // SENSIBLE (revisión humana): un recifrado en curso no puede resucitar un token que una persona ya rotó.
  it('no reemplaza si el secreto ya cambió de versión o de DEK (conflicto) y deja el texto como estaba', async () => {
    const fixture = await seedFixture('stores-conflict');
    const integrationId = await seedIntegration(fixture);

    const staleSecretVersion = await inOrg(fixture.organization, () =>
      secrets.replaceSecret({
        integrationId,
        field: 'bot_token',
        expectedDekVersion: OLD_DEK_VERSION,
        expectedSecretVersion: SECRET_VERSION - 1,
        ciphertext: RESEALED_CIPHERTEXT,
        nonce: RESEALED_NONCE,
        dekVersion: NEW_DEK_VERSION,
      }),
    );
    const staleDekVersion = await inOrg(fixture.organization, () =>
      secrets.replaceSecret({
        integrationId,
        field: 'bot_token',
        expectedDekVersion: NEW_DEK_VERSION,
        expectedSecretVersion: SECRET_VERSION,
        ciphertext: RESEALED_CIPHERTEXT,
        nonce: RESEALED_NONCE,
        dekVersion: NEW_DEK_VERSION,
      }),
    );

    expect(staleSecretVersion).toBe(false);
    expect(staleDekVersion).toBe(false);
    const stored = await db.admin.query<{ dek_version: number; ciphertext: Buffer }>(
      'select dek_version, ciphertext from integration_secrets where integration_id = $1',
      [integrationId],
    );
    expect(stored.rows[0]?.dek_version).toBe(OLD_DEK_VERSION);
    expect([...(stored.rows[0]?.ciphertext ?? [])]).toEqual([...CIPHERTEXT]);
  });

  // SENSIBLE (revisión humana): el recifrado de una organización nunca ve ni toca los secretos de otra.
  it('no ve ni reemplaza los secretos de otra organización', async () => {
    const mine = await seedFixture('stores-mine');
    const theirs = await seedFixture('stores-theirs');
    const theirIntegration = await seedIntegration(theirs);

    const seen = await inOrg(mine.organization, () =>
      secrets.lockSecretsBelowVersion(NEW_DEK_VERSION, 10, null),
    );
    const replaced = await inOrg(mine.organization, () =>
      secrets.replaceSecret({
        integrationId: theirIntegration,
        field: 'bot_token',
        expectedDekVersion: OLD_DEK_VERSION,
        expectedSecretVersion: SECRET_VERSION,
        ciphertext: RESEALED_CIPHERTEXT,
        nonce: RESEALED_NONCE,
        dekVersion: NEW_DEK_VERSION,
      }),
    );
    const pending = await inOrg(mine.organization, () =>
      secrets.countSecretsBelowVersion(NEW_DEK_VERSION),
    );

    expect(seen).toEqual([]);
    expect(replaced).toBe(false);
    expect(pending).toBe(0);
  });
});

describe('PgTelegramChannelStore', () => {
  it('devuelve el canal activo con su chat y su token todavía cifrado', async () => {
    const fixture = await seedFixture('channels-active');
    const integrationId = await seedIntegration(fixture);

    const channel = await inOrg(fixture.organization, () =>
      channels.findActiveChannel('telegram_infra'),
    );

    expect(channel).toMatchObject({
      integrationId,
      chatId: CHAT_ID,
      botTokenVersion: SECRET_VERSION,
      botToken: { dekVersion: OLD_DEK_VERSION },
    });
    expect([...(channel?.botToken.ciphertext ?? [])]).toEqual([...CIPHERTEXT]);
  });

  it('no devuelve un canal archivado, sin token, sin chat legible ni de otro tipo', async () => {
    const archived = await seedFixture('channels-archived');
    await seedIntegration(archived, { archive: true });
    const withoutToken = await seedFixture('channels-no-token');
    await seedIntegration(withoutToken, { dekVersion: null });
    const withoutChat = await seedFixture('channels-no-chat');
    await seedIntegration(withoutChat, { kind: 'telegram_security', chatId: null });
    const otherKind = await seedFixture('channels-other-kind');
    await seedIntegration(otherKind, { kind: 'telegram_security', chatId: null });

    const results = {
      archived: await inOrg(archived.organization, () =>
        channels.findActiveChannel('telegram_infra'),
      ),
      withoutToken: await inOrg(withoutToken.organization, () =>
        channels.findActiveChannel('telegram_infra'),
      ),
      withoutChat: await inOrg(withoutChat.organization, () =>
        channels.findActiveChannel('telegram_security'),
      ),
      otherKind: await inOrg(otherKind.organization, () =>
        channels.findActiveChannel('telegram_infra'),
      ),
    };

    expect(results).toEqual({
      archived: null,
      withoutToken: null,
      withoutChat: null,
      otherKind: null,
    });
  });

  // SENSIBLE (revisión humana): el canal de una organización nunca sale en la lectura de otra.
  it('no devuelve el canal de otra organización', async () => {
    const mine = await seedFixture('channels-iso-mine');
    const theirs = await seedFixture('channels-iso-theirs');
    await seedIntegration(theirs);

    const channel = await inOrg(mine.organization, () =>
      channels.findActiveChannel('telegram_infra'),
    );

    expect(channel).toBeNull();
  });
});
