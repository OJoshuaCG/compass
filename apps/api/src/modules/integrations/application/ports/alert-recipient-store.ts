import type { Rank, UserId } from '../../../../shared/kernel/index.js';
import type { AlertRecipientStatus, SecurityAlertEventCode } from '../../domain/alert-recipient.js';

/**
 * Un destinatario tal como lo ve quien administra el canal. NO incluye el identificador de chat (dato personal)
 * ni la huella del código: solo si ya está vinculado.
 */
export interface AlertRecipientRecord {
  readonly userId: string;
  readonly displayName: string;
  readonly status: AlertRecipientStatus;
  readonly eventCodes: readonly SecurityAlertEventCode[];
  /** Hasta cuándo vale el código pendiente; `null` si no hay uno. */
  readonly linkExpiresAt: Date | null;
  readonly linkedAt: Date | null;
}

/** A quién se le puede mandar un aviso: su chat (dato personal) y el rango con que se calcula su permiso. */
export interface LinkedRecipient {
  readonly userId: UserId;
  readonly chatId: string;
  readonly rank: Rank;
}

/** Destinatarios de la organización fijada por el aislamiento por filas. */
export interface AlertRecipientStore {
  /** Las personas activas con fila de destinatario, ordenadas por nombre. */
  list(): Promise<readonly AlertRecipientRecord[]>;
  /** Bloquea la fila hasta el fin de la transacción; `null` si la persona nunca se registró. */
  findForUpdate(userId: string): Promise<AlertRecipientRecord | null>;
  /**
   * Deja a la persona esperando un código: crea la fila o la reinicia (si estaba vinculada, el chat anterior se
   * borra). Guarda solo la huella del código.
   */
  startLink(userId: string, codeHash: Uint8Array, expiresAt: Date): Promise<void>;
  /** Da de baja: borra el chat, la huella y la caducidad. La fila se conserva (la auditoría apunta a ella). */
  unlink(userId: string): Promise<void>;
  setEventCodes(userId: string, eventCodes: readonly SecurityAlertEventCode[]): Promise<void>;
  /** Si alguna persona espera un código que todavía no caduca (evita llamar a Telegram sin motivo). */
  hasPendingLink(now: Date): Promise<boolean>;
  /**
   * Consume el código de un solo uso y vincula el chat a quien lo generó. Devuelve su id, o `null` si el código
   * no existe, ya se usó o caducó, la persona ya no está activa o ese chat ya está vinculado a otra persona.
   */
  completeLink(codeHash: Uint8Array, chatId: string, now: Date): Promise<string | null>;
  /**
   * A quién avisar de un evento: personas vinculadas que eligieron recibirlo, activas y de rango de
   * Administrador o superior (el permiso `alerts.security.manage` tiene techo 1). Es el único método que devuelve
   * el chat; solo lo usa quien envía, y el chat jamás se registra.
   */
  listLinkedForEvent(eventCode: SecurityAlertEventCode): Promise<readonly LinkedRecipient[]>;
  /**
   * Todas las personas vinculadas de la organización, activas o no, con el rango con que se calcula su permiso. No
   * devuelve el chat: sirve para revisar quién sigue pudiendo recibir avisos, no para enviarles nada.
   */
  listLinkedRecipients(): Promise<readonly { readonly userId: UserId; readonly rank: Rank }[]>;
}
