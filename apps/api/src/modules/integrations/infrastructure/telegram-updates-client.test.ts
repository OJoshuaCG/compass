import { describe, expect, it, vi } from 'vitest';

import type {
  OutboundHttpsClient,
  OutboundHttpsRequest,
  OutboundHttpsResult,
} from '../application/ports/outbound-https-client.js';
import { TelegramUpdatesClient } from './telegram-updates-client.js';

const VALID_TOKEN = '123456789:AAFakeTokenForTestsOnly_0123456789abcd';

function buildClient(result: OutboundHttpsResult) {
  const send = vi.fn<(request: OutboundHttpsRequest) => Promise<OutboundHttpsResult>>(() =>
    Promise.resolve(result),
  );
  const client: OutboundHttpsClient = { send };
  return { reader: new TelegramUpdatesClient(client), send };
}

const okBody = (result: unknown[]): OutboundHttpsResult => ({
  ok: true,
  status: 200,
  bodyText: JSON.stringify({ ok: true, result }),
});

describe('TelegramUpdatesClient.fetchUpdates', () => {
  it('consulta la dirección fija sin espera larga y pide solo mensajes', async () => {
    const { reader, send } = buildClient(okBody([]));

    await reader.fetchUpdates(VALID_TOKEN);

    const sent = send.mock.calls[0]?.[0];
    expect(sent?.url).toBe(`https://api.telegram.org/bot${VALID_TOKEN}/getUpdates`);
    expect(sent?.method).toBe('POST');
    expect(JSON.parse(sent?.body ?? '{}')).toEqual({
      timeout: 0,
      limit: 100,
      allowed_updates: ['message'],
    });
  });

  it('devuelve solo los mensajes de chats privados con texto y el mayor número visto', async () => {
    const { reader } = buildClient(
      okBody([
        { update_id: 10, message: { text: '/start abc', chat: { id: 555, type: 'private' } } },
        { update_id: 11, message: { text: 'hola', chat: { id: -100, type: 'group' } } },
        { update_id: 12, message: { chat: { id: 556, type: 'private' } } },
        { update_id: 13 },
      ]),
    );

    const result = await reader.fetchUpdates(VALID_TOKEN);

    expect(result).toEqual({
      ok: true,
      messages: [{ updateId: 10, chatId: '555', text: '/start abc' }],
      lastUpdateId: 13,
    });
  });

  it('sin avisos, no hay nada que confirmar', async () => {
    const { reader } = buildClient(okBody([]));

    expect(await reader.fetchUpdates(VALID_TOKEN)).toEqual({
      ok: true,
      messages: [],
      lastUpdateId: null,
    });
  });

  it.each([
    [401, 'CREDENTIALS_REJECTED'],
    [404, 'CREDENTIALS_REJECTED'],
    [409, 'UNAVAILABLE'],
    [429, 'RATE_LIMITED'],
    [500, 'UNAVAILABLE'],
  ])('traduce el estado %i al código estable %s', async (status, code) => {
    const { reader } = buildClient({ ok: true, status, bodyText: '{"description":"secreto"}' });

    expect(await reader.fetchUpdates(VALID_TOKEN)).toEqual({ ok: false, code });
  });

  it('un fallo de red es reintentable y una respuesta con otra forma no se interpreta', async () => {
    expect(
      await buildClient({ ok: false, code: 'TIMEOUT' }).reader.fetchUpdates(VALID_TOKEN),
    ).toEqual({ ok: false, code: 'UNAVAILABLE' });
    expect(
      await buildClient({ ok: true, status: 200, bodyText: '[]' }).reader.fetchUpdates(VALID_TOKEN),
    ).toEqual({ ok: false, code: 'UNAVAILABLE' });
    expect(
      await buildClient({ ok: true, status: 200, bodyText: 'no es json' }).reader.fetchUpdates(
        VALID_TOKEN,
      ),
    ).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });

  it.each(['sin-formato', '123:corto', '123456789:AAFake/../../otra-ruta-0123456789', ''])(
    'rechaza el token mal formado %j sin llamar a la red',
    async (badToken) => {
      const { reader, send } = buildClient(okBody([]));

      expect(await reader.fetchUpdates(badToken)).toEqual({
        ok: false,
        code: 'CREDENTIALS_REJECTED',
      });
      expect(send).not.toHaveBeenCalled();
    },
  );
});

describe('TelegramUpdatesClient.acknowledge', () => {
  it('pide con el número siguiente para que Telegram deje de entregar lo leído', async () => {
    const { reader, send } = buildClient(okBody([]));

    const result = await reader.acknowledge(VALID_TOKEN, 41);

    expect(result).toEqual({ ok: true });
    expect(JSON.parse(send.mock.calls[0]?.[0].body ?? '{}')).toMatchObject({ offset: 42 });
  });

  it('informa si no se pudo confirmar', async () => {
    const { reader } = buildClient({ ok: false, code: 'NETWORK_ERROR' });

    expect(await reader.acknowledge(VALID_TOKEN, 1)).toEqual({ ok: false });
  });
});
