import { z } from 'zod';

import type { OutboundHttpsClient } from '../application/ports/outbound-https-client.js';
import type { TelegramFailureCode } from '../application/ports/telegram-sender.js';
import type {
  TelegramPrivateMessage,
  TelegramUpdatesReader,
  TelegramUpdatesResult,
} from '../application/ports/telegram-updates-reader.js';
import { TELEGRAM_BOT_TOKEN_PATTERN } from '../domain/integration-config.js';

/** Host fijo: la persona aporta el token, nunca la dirección (ADR 0047). */
const TELEGRAM_API_ORIGIN = 'https://api.telegram.org';
/** Tope de avisos por consulta; si hay más, la siguiente pasada lee el resto. */
const UPDATES_PER_REQUEST = 100;
const HTTP_STATUS_OK = 200;
const HTTP_STATUS_UNAUTHORIZED = 401;
const HTTP_STATUS_NOT_FOUND = 404;
const HTTP_STATUS_CONFLICT = 409;
const HTTP_STATUS_TOO_MANY_REQUESTS = 429;

const updatesResponseSchema = z.object({
  ok: z.literal(true),
  result: z.array(
    z.object({
      update_id: z.number().int(),
      message: z
        .object({
          text: z.string().optional(),
          chat: z.object({ id: z.number().int(), type: z.string() }),
        })
        .optional(),
    }),
  ),
});

function failure(code: TelegramFailureCode): TelegramUpdatesResult {
  return { ok: false, code };
}

/**
 * Cliente de `getUpdates` sobre el cliente HTTPS saliente. Sin espera larga (`timeout: 0`): el comando corre por
 * cron y no debe quedarse colgado. Pide solo mensajes. Nunca registra el token ni lo que contestó Telegram.
 */
export class TelegramUpdatesClient implements TelegramUpdatesReader {
  constructor(private readonly httpsClient: OutboundHttpsClient) {}

  async fetchUpdates(botToken: string): Promise<TelegramUpdatesResult> {
    const response = await this.call(botToken, {
      timeout: 0,
      limit: UPDATES_PER_REQUEST,
      allowed_updates: ['message'],
    });
    if (!response.ok) return failure(response.code);

    const parsed = updatesResponseSchema.safeParse(safeJson(response.bodyText));
    // Una respuesta que no tiene la forma esperada no es una orden: se reintenta en la siguiente pasada.
    if (!parsed.success) return failure('UNAVAILABLE');

    const messages: TelegramPrivateMessage[] = [];
    let lastUpdateId: number | null = null;
    for (const update of parsed.data.result) {
      lastUpdateId = Math.max(lastUpdateId ?? update.update_id, update.update_id);
      const message = update.message;
      if (message?.chat.type !== 'private' || message.text === undefined) continue;
      messages.push({
        updateId: update.update_id,
        chatId: String(message.chat.id),
        text: message.text,
      });
    }
    return { ok: true, messages, lastUpdateId };
  }

  async acknowledge(botToken: string, lastUpdateId: number): Promise<{ readonly ok: boolean }> {
    const response = await this.call(botToken, {
      offset: lastUpdateId + 1,
      limit: 1,
      timeout: 0,
      allowed_updates: ['message'],
    });
    return { ok: response.ok };
  }

  private async call(
    botToken: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: true; bodyText: string } | { ok: false; code: TelegramFailureCode }> {
    // Un token mal formado nunca se concatena en la ruta: evita rutas inesperadas con `/` o `?`.
    if (!TELEGRAM_BOT_TOKEN_PATTERN.test(botToken)) {
      return { ok: false, code: 'CREDENTIALS_REJECTED' };
    }
    const result = await this.httpsClient.send({
      url: `${TELEGRAM_API_ORIGIN}/bot${botToken}/getUpdates`,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    // Cualquier fallo de red, tiempo o destino se puede reintentar en la siguiente pasada.
    if (!result.ok) return { ok: false, code: 'UNAVAILABLE' };
    if (result.status === HTTP_STATUS_OK) return { ok: true, bodyText: result.bodyText };
    if (result.status === HTTP_STATUS_UNAUTHORIZED || result.status === HTTP_STATUS_NOT_FOUND) {
      return { ok: false, code: 'CREDENTIALS_REJECTED' };
    }
    // 409: otro proceso (o un webhook activo) está leyendo con el mismo bot.
    if (result.status === HTTP_STATUS_CONFLICT) return { ok: false, code: 'UNAVAILABLE' };
    if (result.status === HTTP_STATUS_TOO_MANY_REQUESTS) return { ok: false, code: 'RATE_LIMITED' };
    return { ok: false, code: 'UNAVAILABLE' };
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
