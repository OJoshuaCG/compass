import type { TelegramFailureCode } from './telegram-sender.js';

/** Un mensaje que una persona escribió al bot en un chat PRIVADO. Los de grupos y canales se descartan. */
export interface TelegramPrivateMessage {
  /** Número del aviso de Telegram; sirve para confirmar (consumir) lo ya leído. */
  readonly updateId: number;
  /** Identificador del chat: dato personal, nunca se registra. */
  readonly chatId: string;
  /** Texto tal como llegó; quien lo usa lo valida. */
  readonly text: string;
}

export type TelegramUpdatesResult =
  | {
      readonly ok: true;
      readonly messages: readonly TelegramPrivateMessage[];
      /** El mayor `updateId` visto (incluidos los avisos descartados), o `null` si no llegó nada. */
      readonly lastUpdateId: number | null;
    }
  | { readonly ok: false; readonly code: TelegramFailureCode };

/**
 * Lectura de lo que las personas escriben al bot (consulta periódica, sin webhook: decisión del dueño del
 * 2026-12-02). El token viaja solo hacia el adaptador.
 */
export interface TelegramUpdatesReader {
  fetchUpdates(botToken: string): Promise<TelegramUpdatesResult>;
  /** Confirma hasta `lastUpdateId`: Telegram deja de entregar lo anterior. */
  acknowledge(botToken: string, lastUpdateId: number): Promise<{ readonly ok: boolean }>;
}
