/**
 * SENSIBLE (ruta protegida: integraciones y secretos). Esta prueba la debe revisar una persona.
 * Vinculación de chats de Telegram (COD-25): solo un código válido vincula, el texto ajeno se ignora sin
 * responder, el token solo viaja al adaptador, y confirmar a Telegram ocurre después de guardar.
 */
import { describe, expect, it, vi } from 'vitest';

import { DomainError } from '../../../shared/kernel/index.js';
import type { OrganizationId } from '../../../shared/kernel/index.js';
import type { ScopeContext, TenantScope } from '../../organization/index.js';
import { LINK_CONFIRMATION_TEXT } from '../domain/alert-recipient.js';
import { LinkTelegramRecipients } from './link-telegram-recipients.js';
import type { LinkTelegramRecipientsDeps } from './link-telegram-recipients.js';
import type {
  TelegramPrivateMessage,
  TelegramUpdatesResult,
} from './ports/telegram-updates-reader.js';

const ORG_A = '0198aaaa-0000-7000-8000-00000000000a' as OrganizationId;
const ORG_B = '0198aaaa-0000-7000-8000-00000000000b' as OrganizationId;
const NOW = new Date('2026-12-02T10:00:00.000Z');
const BOT_TOKEN = '123456789:AAFakeTokenForTestsOnly_0123456789abcd';
const VALID_CODE = 'ab'.repeat(16);
const CODE_HASH = new Uint8Array(32).fill(5);
const CHAT_ID = '424242';
const USER_ID = '0198bbbb-0000-7000-8000-000000000001';

interface Options {
  readonly organizations?: readonly OrganizationId[];
  readonly hasPending?: boolean;
  readonly hasChannel?: boolean;
  readonly messages?: readonly TelegramPrivateMessage[];
  readonly lastUpdateId?: number | null;
  readonly fetchResult?: TelegramUpdatesResult;
  readonly completedUser?: string | null;
  readonly decryptFails?: boolean;
  readonly failingOrganization?: OrganizationId;
  readonly acknowledgeFails?: boolean;
}

function build(options: Options = {}) {
  const events: string[] = [];
  const organizations = options.organizations ?? [ORG_A];
  const scope = {
    runAs: async <T>(context: ScopeContext, fn: () => Promise<T>) => {
      if (options.failingOrganization === context.organizationId) throw new Error('db down');
      const value = await fn();
      events.push(`commit:${context.organizationId}`);
      return value;
    },
  } as unknown as TenantScope;
  const completeLink = vi.fn<
    (hash: Uint8Array, chatId: string, now: Date) => Promise<string | null>
  >(() => Promise.resolve(options.completedUser === undefined ? USER_ID : options.completedUser));
  const fetchUpdates = vi.fn<(botToken: string) => Promise<TelegramUpdatesResult>>(() =>
    Promise.resolve(
      options.fetchResult ?? {
        ok: true,
        messages: options.messages ?? [],
        lastUpdateId: options.lastUpdateId ?? null,
      },
    ),
  );
  const acknowledge = vi.fn((_token: string, lastUpdateId: number) => {
    events.push(`ack:${String(lastUpdateId)}`);
    return Promise.resolve({ ok: options.acknowledgeFails !== true });
  });
  const send = vi.fn<
    (message: { botToken: string; chatId: string; text: string }) => Promise<{ ok: true }>
  >(() => {
    events.push('send');
    return Promise.resolve({ ok: true });
  });
  const record = vi.fn<(event: Record<string, unknown>) => Promise<{ ok: true }>>(() =>
    Promise.resolve({ ok: true }),
  );
  const decrypt = vi.fn(() =>
    Promise.resolve(
      options.decryptFails === true
        ? { ok: false as const, error: new DomainError('CRYPTO.DECRYPT_FAILED', 'cannot open') }
        : { ok: true as const, value: new TextEncoder().encode(BOT_TOKEN) },
    ),
  );
  const deps = {
    organizations: { listIds: () => Promise.resolve(organizations) },
    scope,
    recipients: {
      hasPendingLink: vi.fn(() => Promise.resolve(options.hasPending ?? true)),
      completeLink,
    },
    integrations: {
      findActiveByKind: vi.fn(() =>
        Promise.resolve(
          options.hasChannel === false ? null : { id: 'channel-1', hasBotToken: true },
        ),
      ),
      findSecret: vi.fn(() =>
        Promise.resolve({
          secretVersion: 3,
          encrypted: { ciphertext: new Uint8Array(1), nonce: new Uint8Array(12), dekVersion: 1 },
        }),
      ),
    },
    cipher: { decrypt },
    primitives: { sha256: () => CODE_HASH },
    updates: { fetchUpdates, acknowledge },
    sender: { send },
    audit: { record },
    ids: { next: () => 'request-1' },
    clock: { now: () => NOW },
  } as unknown as LinkTelegramRecipientsDeps;
  return {
    useCase: new LinkTelegramRecipients(deps),
    events,
    completeLink,
    fetchUpdates,
    acknowledge,
    send,
    record,
    decrypt,
  };
}

const message = (text: string, updateId = 1): TelegramPrivateMessage => ({
  updateId,
  chatId: CHAT_ID,
  text,
});

describe('LinkTelegramRecipients: cuándo consulta al bot', () => {
  it('sin nadie esperando un código no abre el token ni llama a Telegram', async () => {
    const { useCase, fetchUpdates, decrypt } = build({ hasPending: false });

    const summary = await useCase.execute();

    expect(summary).toMatchObject({ organizations: 1, polled: 0, linked: 0 });
    expect(decrypt).not.toHaveBeenCalled();
    expect(fetchUpdates).not.toHaveBeenCalled();
  });

  it('sin bot de seguridad activo no consulta', async () => {
    const { useCase, fetchUpdates } = build({ hasChannel: false });

    await useCase.execute();

    expect(fetchUpdates).not.toHaveBeenCalled();
  });
});

describe('LinkTelegramRecipients: qué vincula', () => {
  it('un /start con código válido vincula el chat, audita a la persona y le confirma', async () => {
    const { useCase, completeLink, record, send, fetchUpdates } = build({
      messages: [message(`/start ${VALID_CODE}`)],
      lastUpdateId: 7,
    });

    const summary = await useCase.execute();

    expect(summary).toMatchObject({ polled: 1, linked: 1, failedOrganizations: [] });
    expect(fetchUpdates).toHaveBeenCalledWith(BOT_TOKEN);
    expect(completeLink).toHaveBeenCalledWith(CODE_HASH, CHAT_ID, NOW);
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      action: 'integration.recipient_linked',
      actorId: USER_ID,
      targetId: USER_ID,
      metadata: {},
    });
    expect(JSON.stringify(record.mock.calls)).not.toContain(CHAT_ID);
    expect(send).toHaveBeenCalledWith({
      botToken: BOT_TOKEN,
      chatId: CHAT_ID,
      text: LINK_CONFIRMATION_TEXT,
    });
  });

  // SENSIBLE (revisión humana): el bot no es un espejo; lo que no es un código no consulta nada ni contesta.
  it('el texto que no es un código se ignora sin consultar la base ni responder', async () => {
    const { useCase, completeLink, send, record } = build({
      messages: [message('hola'), message('/start'), message(`hola ${VALID_CODE}`)],
      lastUpdateId: 3,
    });

    const summary = await useCase.execute();

    expect(summary.linked).toBe(0);
    expect(completeLink).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  // SENSIBLE (revisión humana): un código desconocido, usado, caducado o de otra persona no vincula ni se delata.
  it('un código que la base no reconoce no vincula, no audita y no responde', async () => {
    const { useCase, record, send } = build({
      messages: [message(`/start ${VALID_CODE}`)],
      lastUpdateId: 3,
      completedUser: null,
    });

    const summary = await useCase.execute();

    expect(summary.linked).toBe(0);
    expect(record).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('LinkTelegramRecipients: confirmar lo leído', () => {
  it('confirma a Telegram DESPUÉS de guardar (confirmar la transacción) y con el último número', async () => {
    const { useCase, events } = build({
      messages: [message(`/start ${VALID_CODE}`, 8)],
      lastUpdateId: 9,
    });

    await useCase.execute();

    expect(events).toEqual([`commit:${ORG_A}`, 'send', 'ack:9']);
  });

  it('sin avisos nuevos no confirma nada', async () => {
    const { useCase, acknowledge } = build({ messages: [], lastUpdateId: null });

    await useCase.execute();

    expect(acknowledge).not.toHaveBeenCalled();
  });
});

describe('LinkTelegramRecipients: acuse de lo leído', () => {
  it('confirma también los avisos que se ignoraron, para que Telegram no los reentregue', async () => {
    const { useCase, acknowledge } = build({
      messages: [message('hola', 4)],
      lastUpdateId: 4,
    });

    await useCase.execute();

    expect(acknowledge).toHaveBeenCalledWith(BOT_TOKEN, 4);
  });

  it('un acuse que Telegram no acepta se reporta para que se vea en el código de salida', async () => {
    const { useCase } = build({
      messages: [message(`/start ${VALID_CODE}`)],
      lastUpdateId: 4,
      acknowledgeFails: true,
    });

    const summary = await useCase.execute();

    expect(summary.linked).toBe(1);
    expect(summary.failedOrganizations).toEqual([
      { organizationId: ORG_A, reason: 'TelegramAcknowledgeFailed' },
    ]);
  });
});

describe('LinkTelegramRecipients: fallos', () => {
  it('un fallo de Telegram se reporta con su código estable y no se confirma nada', async () => {
    const { useCase, acknowledge } = build({
      fetchResult: { ok: false, code: 'CREDENTIALS_REJECTED' },
    });

    const summary = await useCase.execute();

    expect(summary.failedOrganizations).toEqual([
      { organizationId: ORG_A, reason: 'TelegramPollError:CREDENTIALS_REJECTED' },
    ]);
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('un token que no se abre se reporta sin su mensaje y no llama a Telegram', async () => {
    const { useCase, fetchUpdates } = build({ decryptFails: true });

    const summary = await useCase.execute();

    expect(summary.failedOrganizations).toEqual([
      { organizationId: ORG_A, reason: 'DomainError:CRYPTO.DECRYPT_FAILED' },
    ]);
    expect(JSON.stringify(summary)).not.toContain('cannot open');
    expect(fetchUpdates).not.toHaveBeenCalled();
  });

  it('una organización que falla no impide atender a la siguiente', async () => {
    const { useCase, fetchUpdates } = build({
      organizations: [ORG_A, ORG_B],
      failingOrganization: ORG_A,
      messages: [],
    });

    const summary = await useCase.execute();

    expect(summary.failedOrganizations.map((failure) => failure.organizationId)).toEqual([ORG_A]);
    expect(summary.polled).toBe(1);
    expect(fetchUpdates).toHaveBeenCalledOnce();
    expect(JSON.stringify(summary)).not.toContain('db down');
  });

  it('si la auditoría falla, el vínculo se revierte (la excepción sale de la transacción)', async () => {
    const harness = build({ messages: [message(`/start ${VALID_CODE}`)], lastUpdateId: 2 });
    harness.record.mockResolvedValueOnce({
      ok: false,
      error: new DomainError('AUDIT.METADATA_FIELD_NOT_ALLOWED', 'bad'),
    } as unknown as { ok: true });

    const summary = await harness.useCase.execute();

    expect(summary.linked).toBe(0);
    expect(summary.failedOrganizations).toHaveLength(1);
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.acknowledge).not.toHaveBeenCalled();
  });

  // SENSIBLE (revisión humana): nadie recibe «vinculado» por un vínculo que la transacción deshizo.
  it('si el segundo mensaje de un lote falla, nadie recibe confirmación del primero', async () => {
    const harness = build({
      messages: [message(`/start ${VALID_CODE}`, 1), message(`/start ${'cd'.repeat(16)}`, 2)],
      lastUpdateId: 2,
    });
    harness.record.mockResolvedValueOnce({ ok: true });
    harness.record.mockResolvedValueOnce({
      ok: false,
      error: new DomainError('AUDIT.METADATA_FIELD_NOT_ALLOWED', 'bad'),
    } as unknown as { ok: true });

    const summary = await harness.useCase.execute();

    expect(summary.linked).toBe(0);
    expect(summary.failedOrganizations).toHaveLength(1);
    expect(harness.send).not.toHaveBeenCalled();
    expect(harness.acknowledge).not.toHaveBeenCalled();
  });
});
