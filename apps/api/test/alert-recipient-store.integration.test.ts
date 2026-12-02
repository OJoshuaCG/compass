/**
 * SENSIBLE (ruta protegida: integraciones y aislamiento). Esta prueba la debe revisar una persona.
 * Almacén de destinatarios de los avisos de seguridad (COD-25) con el rol de la aplicación (`iam_app`, sin
 * BYPASSRLS): vincular reinicia el estado, la baja borra el chat, las lecturas no exponen el chat y nada cruza de
 * organización.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { SECURITY_ALERT_EVENT_CODE_VALUES } from '@iam/contracts';

import {
  PgAlertRecipientStore,
  SECURITY_ALERT_EVENT_CODES,
} from '../src/modules/integrations/index.js';
import { PgUnitOfWork } from '../src/modules/organization/index.js';
import { AsyncLocalRequestContext } from '../src/shared/infrastructure/async-local-request-context.js';
import { contextFor } from './support/context.js';
import { createTestDatabase } from './support/database.js';
import type { TestDatabase } from './support/database.js';

let db: TestDatabase;
let uow: PgUnitOfWork;
let store: PgAlertRecipientStore;
const requestContext = new AsyncLocalRequestContext();

const CODE_HASH = new Uint8Array(32).fill(9);
const EXPIRES_AT = new Date('2030-01-01T00:00:00.000Z');
const CHAT_ID = '424242';

const inOrg = <T>(org: string, fn: () => Promise<T>): Promise<T> =>
  requestContext.run(contextFor(org), () => uow.run(fn));

interface Fixture {
  readonly organization: string;
  readonly person: string;
  readonly colleague: string;
}

async function seedUser(
  organization: string,
  email: string,
  name: string,
  managerId: string | null,
): Promise<string> {
  // La Raíz (rango 0) no tiene superior; el resto cuelga de ella.
  const rank = managerId === null ? 0 : 1;
  const result = await db.admin.query<{ id: string }>(
    `insert into users (organization_id, email, display_name, rank, status, managed_by, created_by)
     values ($1, $2, $3, $4, 'active', $5, $5) returning id`,
    [organization, email, name, rank, managerId],
  );
  const id = result.rows[0]?.id;
  if (id === undefined) throw new Error('seed failed');
  return id;
}

async function seedFixture(slug: string): Promise<Fixture> {
  const organization = await db.seedOrganization(slug);
  const person = await seedUser(organization, `ana-${slug}@example.test`, 'Ana', null);
  return {
    organization,
    person,
    colleague: await seedUser(organization, `beto-${slug}@example.test`, 'Beto', person),
  };
}

async function linkChatAsLinker(organization: string, userId: string): Promise<void> {
  // La vinculación real la hace el comando del bot; aquí se simula como administrador de la base.
  await db.admin.query(
    `update alert_recipients
        set status = 'linked', chat_id = $3, link_code_hash = null, link_expires_at = null, linked_at = now()
      where organization_id = $1 and user_id = $2`,
    [organization, userId, CHAT_ID],
  );
}

beforeAll(async () => {
  db = await createTestDatabase(inject('adminUrl'));
  uow = new PgUnitOfWork(db.appPool, requestContext, db.independentPool);
  store = new PgAlertRecipientStore(uow);
});

afterAll(async () => {
  await db.close();
});

describe('PgAlertRecipientStore', () => {
  it('startLink crea la fila pendiente con todos los eventos y la lista no muestra el chat', async () => {
    const fixture = await seedFixture('recipients-a');

    await inOrg(fixture.organization, () => store.startLink(fixture.person, CODE_HASH, EXPIRES_AT));
    const rows = await inOrg(fixture.organization, () => store.list());

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: fixture.person,
      displayName: 'Ana',
      status: 'pending',
      linkExpiresAt: EXPIRES_AT,
      linkedAt: null,
    });
    expect(rows[0]?.eventCodes).toHaveLength(5);
    expect(Object.keys(rows[0] ?? {})).not.toContain('chatId');
  });

  it('volver a empezar un vínculo borra el chat anterior', async () => {
    const fixture = await seedFixture('recipients-b');
    await inOrg(fixture.organization, () => store.startLink(fixture.person, CODE_HASH, EXPIRES_AT));
    await linkChatAsLinker(fixture.organization, fixture.person);

    await inOrg(fixture.organization, () =>
      store.startLink(fixture.person, new Uint8Array(32).fill(1), EXPIRES_AT),
    );

    const stored = await db.admin.query<{ status: string; chat_id: string | null }>(
      'select status, chat_id from alert_recipients where organization_id = $1',
      [fixture.organization],
    );
    expect(stored.rows).toEqual([{ status: 'pending', chat_id: null }]);
  });

  it('unlink borra el chat y la huella pero conserva la fila', async () => {
    const fixture = await seedFixture('recipients-c');
    await inOrg(fixture.organization, () => store.startLink(fixture.person, CODE_HASH, EXPIRES_AT));
    await linkChatAsLinker(fixture.organization, fixture.person);

    await inOrg(fixture.organization, () => store.unlink(fixture.person));

    const stored = await db.admin.query<{
      status: string;
      chat_id: string | null;
      link_code_hash: Buffer | null;
    }>('select status, chat_id, link_code_hash from alert_recipients where organization_id = $1', [
      fixture.organization,
    ]);
    expect(stored.rows).toEqual([{ status: 'unlinked', chat_id: null, link_code_hash: null }]);
  });

  it('setEventCodes guarda el subconjunto elegido', async () => {
    const fixture = await seedFixture('recipients-d');
    await inOrg(fixture.organization, () => store.startLink(fixture.person, CODE_HASH, EXPIRES_AT));

    await inOrg(fixture.organization, () =>
      store.setEventCodes(fixture.person, ['root_transfer', 'totp_exported']),
    );

    const found = await inOrg(fixture.organization, () => store.findForUpdate(fixture.person));
    expect(found?.eventCodes).toEqual(['root_transfer', 'totp_exported']);
  });

  it('la lista omite a las personas dadas de baja de la organización', async () => {
    const fixture = await seedFixture('recipients-e');
    await inOrg(fixture.organization, () => store.startLink(fixture.person, CODE_HASH, EXPIRES_AT));
    await inOrg(fixture.organization, () =>
      store.startLink(fixture.colleague, CODE_HASH, EXPIRES_AT),
    );
    await db.admin.query("update users set status = 'deactivated' where id = $1", [
      fixture.colleague,
    ]);

    const rows = await inOrg(fixture.organization, () => store.list());

    expect(rows.map((row) => row.userId)).toEqual([fixture.person]);
  });

  // SENSIBLE (revisión humana): una organización no ve ni toca los destinatarios de otra.
  it('no ve ni modifica los destinatarios de otra organización', async () => {
    const mine = await seedFixture('recipients-f');
    const theirs = await seedFixture('recipients-g');
    await inOrg(theirs.organization, () => store.startLink(theirs.person, CODE_HASH, EXPIRES_AT));

    const listed = await inOrg(mine.organization, () => store.list());
    const found = await inOrg(mine.organization, () => store.findForUpdate(theirs.person));
    await inOrg(mine.organization, () => store.unlink(theirs.person));

    expect(listed).toEqual([]);
    expect(found).toBeNull();
    const untouched = await db.admin.query<{ status: string }>(
      'select status from alert_recipients where organization_id = $1',
      [theirs.organization],
    );
    expect(untouched.rows).toEqual([{ status: 'pending' }]);
  });

  it('la lista del dominio, la de los contratos y la restricción de la base coinciden', async () => {
    const fixture = await seedFixture('recipients-h');
    await inOrg(fixture.organization, () => store.startLink(fixture.person, CODE_HASH, EXPIRES_AT));

    // La base rechaza cualquier código fuera de su lista: si el dominio agregara uno sin migración, esto falla.
    await inOrg(fixture.organization, () =>
      store.setEventCodes(fixture.person, SECURITY_ALERT_EVENT_CODES),
    );

    const found = await inOrg(fixture.organization, () => store.findForUpdate(fixture.person));
    expect(found?.eventCodes).toEqual([...SECURITY_ALERT_EVENT_CODES]);
    expect([...SECURITY_ALERT_EVENT_CODE_VALUES]).toEqual([...SECURITY_ALERT_EVENT_CODES]);
  });

  describe('vinculación con el código de un solo uso', () => {
    const NOW = new Date('2029-06-01T00:00:00.000Z');
    const WRONG_HASH = new Uint8Array(32).fill(2);

    async function pendingPerson(slug: string): Promise<Fixture> {
      const fixture = await seedFixture(slug);
      await inOrg(fixture.organization, () =>
        store.startLink(fixture.person, CODE_HASH, EXPIRES_AT),
      );
      return fixture;
    }

    it('un código válido vincula el chat, consume el código y queda registrado', async () => {
      const fixture = await pendingPerson('link-a');

      const userId = await inOrg(fixture.organization, () =>
        store.completeLink(CODE_HASH, CHAT_ID, NOW),
      );

      expect(userId).toBe(fixture.person);
      const stored = await db.admin.query<{
        status: string;
        chat_id: string;
        link_code_hash: Buffer | null;
        link_expires_at: Date | null;
      }>(
        'select status, chat_id, link_code_hash, link_expires_at from alert_recipients where organization_id = $1',
        [fixture.organization],
      );
      expect(stored.rows).toEqual([
        { status: 'linked', chat_id: CHAT_ID, link_code_hash: null, link_expires_at: null },
      ]);
    });

    // SENSIBLE (revisión humana): el código solo sirve una vez.
    it('el mismo código no vincula dos veces', async () => {
      const fixture = await pendingPerson('link-b');
      await inOrg(fixture.organization, () => store.completeLink(CODE_HASH, CHAT_ID, NOW));

      const second = await inOrg(fixture.organization, () =>
        store.completeLink(CODE_HASH, '777', NOW),
      );

      expect(second).toBeNull();
    });

    it('un código equivocado o caducado no vincula nada', async () => {
      const fixture = await pendingPerson('link-c');

      const wrong = await inOrg(fixture.organization, () =>
        store.completeLink(WRONG_HASH, CHAT_ID, NOW),
      );
      const expired = await inOrg(fixture.organization, () =>
        store.completeLink(CODE_HASH, CHAT_ID, new Date(EXPIRES_AT.getTime() + 1)),
      );

      expect(wrong).toBeNull();
      expect(expired).toBeNull();
      const stored = await db.admin.query<{ status: string }>(
        'select status from alert_recipients where organization_id = $1',
        [fixture.organization],
      );
      expect(stored.rows).toEqual([{ status: 'pending' }]);
    });

    // SENSIBLE (revisión humana): un chat ya vinculado a otra persona no se roba con un código propio.
    it('un chat ya vinculado a otra persona no se puede vincular a una segunda', async () => {
      const fixture = await pendingPerson('link-d');
      await inOrg(fixture.organization, () =>
        store.startLink(fixture.colleague, new Uint8Array(32).fill(3), EXPIRES_AT),
      );
      await inOrg(fixture.organization, () => store.completeLink(CODE_HASH, CHAT_ID, NOW));

      const stolen = await inOrg(fixture.organization, () =>
        store.completeLink(new Uint8Array(32).fill(3), CHAT_ID, NOW),
      );

      expect(stolen).toBeNull();
    });

    it('quien dejó de estar activa no se vincula', async () => {
      const fixture = await pendingPerson('link-e');
      await db.admin.query("update users set status = 'deactivated' where id = $1", [
        fixture.person,
      ]);

      const userId = await inOrg(fixture.organization, () =>
        store.completeLink(CODE_HASH, CHAT_ID, NOW),
      );

      expect(userId).toBeNull();
    });

    // SENSIBLE (revisión humana): el código de una organización no vincula en otra.
    it('un código de otra organización no vincula', async () => {
      const mine = await seedFixture('link-f');
      const theirs = await pendingPerson('link-g');

      const userId = await inOrg(mine.organization, () =>
        store.completeLink(CODE_HASH, CHAT_ID, NOW),
      );

      expect(userId).toBeNull();
      const stored = await db.admin.query<{ status: string }>(
        'select status from alert_recipients where organization_id = $1',
        [theirs.organization],
      );
      expect(stored.rows).toEqual([{ status: 'pending' }]);
    });

    it('hasPendingLink solo es verdadero mientras hay un código sin caducar', async () => {
      const fixture = await pendingPerson('link-h');

      const before = await inOrg(fixture.organization, () => store.hasPendingLink(NOW));
      const after = await inOrg(fixture.organization, () =>
        store.hasPendingLink(new Date(EXPIRES_AT.getTime() + 1)),
      );
      await inOrg(fixture.organization, () => store.completeLink(CODE_HASH, CHAT_ID, NOW));
      const consumed = await inOrg(fixture.organization, () => store.hasPendingLink(NOW));

      expect([before, after, consumed]).toEqual([true, false, false]);
    });
  });
});
