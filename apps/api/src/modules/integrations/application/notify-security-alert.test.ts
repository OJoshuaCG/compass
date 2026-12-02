/**
 * SENSIBLE (ruta protegida: integraciones y secretos). Esta prueba la debe revisar una persona.
 * Entrega de los avisos de seguridad por Telegram (COD-25): solo a quienes vincularon su chat y eligieron el
 * evento, un aviso por persona aunque el outbox reintente, texto fijo sin datos del evento y manejo de fallos.
 */
import { describe, expect, it, vi } from 'vitest';

import { DomainError } from '../../../shared/kernel/index.js';
import type { OrganizationId, Rank, UserId } from '../../../shared/kernel/index.js';
import { SECURITY_ALERT_HEADING, securityAlertTelegramKey } from '../domain/security-alert.js';
import { NotifySecurityAlert } from './notify-security-alert.js';
import type { NotifySecurityAlertDeps } from './notify-security-alert.js';
import type { TelegramSendResult } from './ports/telegram-sender.js';

const ORGANIZATION_ID = '0198aaaa-0000-7000-8000-00000000000a' as OrganizationId;
const BOT_TOKEN = '123456789:AAFakeTokenForTestsOnly_0123456789abcd';
const EVENT_ID = 'event-1';
const AUDIT_EVENT_ID = '0198cccc-0000-7000-8000-000000000001';
const OCCURRED_AT = '2026-12-02T10:00:00.000Z';
const ANA = { userId: 'user-ana' as UserId, chatId: '1001', rank: 1 as Rank };
const BETO = { userId: 'user-beto' as UserId, chatId: '1002', rank: 1 as Rank };

const payload = (code = 'totp_exported'): Record<string, string> => ({
  code,
  occurredAt: OCCURRED_AT,
  auditEventId: AUDIT_EVENT_ID,
});

interface Options {
  readonly targets?: readonly { userId: UserId; chatId: string; rank: Rank }[];
  readonly withoutPermission?: readonly string[];
  readonly hasChannel?: boolean;
  readonly hasSecret?: boolean;
  readonly decryptFails?: boolean;
  readonly sendResults?: Readonly<Record<string, TelegramSendResult>>;
  readonly alreadyDelivered?: readonly string[];
}

function build(options: Options = {}) {
  const delivered = new Set(options.alreadyDelivered ?? []);
  const listLinkedForEvent = vi.fn(() => Promise.resolve(options.targets ?? [ANA, BETO]));
  const send = vi.fn((message: { botToken: string; chatId: string; text: string }) =>
    Promise.resolve<TelegramSendResult>(options.sendResults?.[message.chatId] ?? { ok: true }),
  );
  const markDelivered = vi.fn((_eventId: string, key: string) => {
    delivered.add(key);
    return Promise.resolve();
  });
  const decrypt = vi.fn(() =>
    Promise.resolve(
      options.decryptFails === true
        ? { ok: false as const, error: new DomainError('CRYPTO.DECRYPT_FAILED', 'cannot open') }
        : { ok: true as const, value: new TextEncoder().encode(BOT_TOKEN) },
    ),
  );
  const deps = {
    recipients: { listLinkedForEvent },
    permission: {
      holdsPermission: (userId: string) =>
        Promise.resolve(options.withoutPermission?.includes(userId) !== true),
    },
    integrations: {
      findActiveByKind: vi.fn(() =>
        Promise.resolve(
          options.hasChannel === false ? null : { id: 'channel-1', hasBotToken: true },
        ),
      ),
      findSecret: vi.fn(() =>
        Promise.resolve(
          options.hasSecret === false
            ? null
            : {
                secretVersion: 3,
                encrypted: {
                  ciphertext: new Uint8Array(1),
                  nonce: new Uint8Array(12),
                  dekVersion: 1,
                },
              },
        ),
      ),
    },
    cipher: { decrypt },
    sender: { send },
    deliveries: {
      wasDelivered: (_eventId: string, key: string) => Promise.resolve(delivered.has(key)),
      markDelivered,
    },
  } as unknown as NotifySecurityAlertDeps;
  const handle = (value: unknown = payload()) =>
    new NotifySecurityAlert(deps).handle({
      eventId: EVENT_ID,
      organizationId: ORGANIZATION_ID,
      payload: value,
    });
  return { handle, listLinkedForEvent, send, markDelivered, decrypt };
}

describe('NotifySecurityAlert: a quién avisa', () => {
  it('manda el aviso a cada destinatario del evento con texto fijo y sin datos del evento', async () => {
    const { handle, send, listLinkedForEvent } = build();

    await handle();

    expect(listLinkedForEvent).toHaveBeenCalledWith('totp_exported');
    expect(send.mock.calls.map(([message]) => message.chatId)).toEqual(['1001', '1002']);
    const first = send.mock.calls[0]?.[0];
    expect(first?.botToken).toBe(BOT_TOKEN);
    expect(first?.text).toContain(SECURITY_ALERT_HEADING);
    expect(first?.text).toContain('segundo factor');
    expect(first?.text).toContain(`UTC: ${OCCURRED_AT}`);
    expect(first?.text).not.toContain(AUDIT_EVENT_ID);
  });

  it('sin destinatarios no hay a quién avisar y el evento se da por atendido', async () => {
    const { handle, send, decrypt } = build({ targets: [] });

    await expect(handle()).resolves.toBeUndefined();

    expect(send).not.toHaveBeenCalled();
    expect(decrypt).not.toHaveBeenCalled();
  });

  // SENSIBLE (revisión humana): un canal roto con personas esperando el aviso no se calla; va a cuarentena.
  it.each([[{ hasChannel: false }], [{ hasSecret: false }]])(
    'con destinatarios pero sin bot activo o sin token (%j) manda el evento a cuarentena',
    async (options) => {
      const { handle, send, decrypt } = build(options);

      await expect(handle()).rejects.toMatchObject({
        code: 'INTEGRATIONS.ALERT_CONFIG_INVALID',
        retryable: false,
      });

      expect(send).not.toHaveBeenCalled();
      expect(decrypt).not.toHaveBeenCalled();
    },
  );

  it('no abre el token si nadie recibirá el aviso', async () => {
    const { handle, decrypt } = build({ targets: [] });

    await handle();

    expect(decrypt).not.toHaveBeenCalled();
  });
});

describe('NotifySecurityAlert: el permiso vigente', () => {
  // SENSIBLE (revisión humana): quien perdió el permiso por un cambio de roles sigue vinculado pero no recibe avisos.
  it('no avisa a quien ya no conserva el permiso y sí a las demás', async () => {
    const { handle, send } = build({ withoutPermission: [ANA.userId] });

    await handle();

    expect(send.mock.calls.map(([message]) => message.chatId)).toEqual(['1002']);
  });

  it('si nadie conserva el permiso no hay a quién avisar y no se abre el token', async () => {
    const { handle, send, decrypt } = build({ withoutPermission: [ANA.userId, BETO.userId] });

    await expect(handle()).resolves.toBeUndefined();

    expect(send).not.toHaveBeenCalled();
    expect(decrypt).not.toHaveBeenCalled();
  });
});

describe('NotifySecurityAlert: idempotencia por persona', () => {
  it('anota cada entrega y el reintento solo reenvía a quien faltó', async () => {
    const { handle, send, markDelivered } = build({
      alreadyDelivered: [securityAlertTelegramKey(ANA.userId)],
    });

    await handle();

    expect(send.mock.calls.map(([message]) => message.chatId)).toEqual(['1002']);
    expect(markDelivered).toHaveBeenCalledOnce();
    expect(markDelivered).toHaveBeenCalledWith(EVENT_ID, securityAlertTelegramKey(BETO.userId));
  });
});

describe('NotifySecurityAlert: fallos', () => {
  it('una falla pasajera con una persona no frena a las demás y se reintenta', async () => {
    const { handle, send, markDelivered } = build({
      sendResults: { '1001': { ok: false, code: 'UNAVAILABLE', retryable: true } },
    });

    await expect(handle()).rejects.toMatchObject({
      code: 'INTEGRATIONS.ALERT_SEND_FAILED',
      retryable: true,
    });

    expect(send).toHaveBeenCalledTimes(2);
    expect(markDelivered).toHaveBeenCalledOnce();
    expect(markDelivered).toHaveBeenCalledWith(EVENT_ID, securityAlertTelegramKey(BETO.userId));
  });

  it('un chat rechazado (la persona bloqueó el bot) se omite sin frenar a las demás ni reintentar', async () => {
    const { handle, markDelivered } = build({
      sendResults: { '1001': { ok: false, code: 'CHAT_REJECTED', retryable: false } },
    });

    await expect(handle()).resolves.toBeUndefined();

    expect(markDelivered).toHaveBeenCalledWith(EVENT_ID, securityAlertTelegramKey(BETO.userId));
  });

  it('si todos los chats rechazan el aviso, nadie lo recibió y va a cuarentena', async () => {
    const rejected: TelegramSendResult = { ok: false, code: 'CHAT_REJECTED', retryable: false };
    const { handle } = build({ sendResults: { '1001': rejected, '1002': rejected } });

    await expect(handle()).rejects.toMatchObject({
      code: 'INTEGRATIONS.ALERT_SEND_FAILED',
      retryable: false,
    });
  });

  it('en un reintento, quien ya recibió el aviso cuenta como alcanzado aunque el otro chat rechace', async () => {
    const { handle } = build({
      alreadyDelivered: [securityAlertTelegramKey(ANA.userId)],
      sendResults: { '1002': { ok: false, code: 'CHAT_REJECTED', retryable: false } },
    });

    await expect(handle()).resolves.toBeUndefined();
  });

  // SENSIBLE (revisión humana): un token rechazado va a cuarentena para que la Raíz se entere.
  it('un token rechazado manda el evento a cuarentena sin reintentar', async () => {
    const { handle, send } = build({
      sendResults: { '1001': { ok: false, code: 'CREDENTIALS_REJECTED', retryable: false } },
    });

    await expect(handle()).rejects.toMatchObject({
      code: 'INTEGRATIONS.ALERT_SEND_FAILED',
      retryable: false,
    });

    expect(send).toHaveBeenCalledOnce();
  });

  it('un token que no se abre se reintenta y no manda nada ni filtra el mensaje', async () => {
    const { handle, send } = build({ decryptFails: true });

    const failure = await handle().catch((error: unknown) => error);

    expect(failure).toMatchObject({
      code: 'INTEGRATIONS.ALERT_SECRET_UNAVAILABLE',
      retryable: true,
    });
    expect((failure as Error).message).not.toContain('cannot open');
    expect(send).not.toHaveBeenCalled();
  });

  it('un código que no es un evento crítico o un contenido inválido va a cuarentena', async () => {
    const { handle, send } = build();

    await expect(handle(payload('clock_skew'))).rejects.toMatchObject({
      code: 'INTEGRATIONS.ALERT_PAYLOAD_INVALID',
    });
    await expect(handle({ code: 'totp_exported' })).rejects.toMatchObject({
      code: 'INTEGRATIONS.ALERT_PAYLOAD_INVALID',
    });
    expect(send).not.toHaveBeenCalled();
  });
});
