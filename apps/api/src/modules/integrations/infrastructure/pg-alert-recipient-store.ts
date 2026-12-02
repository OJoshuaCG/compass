/**
 * Invariantes de seguridad
 * - Todo corre en la transacción en curso: el aislamiento por filas limita las consultas a la organización
 *   fijada; la organización se toma de `app.org_id`, nunca de un parámetro del llamador.
 * - Las lecturas de gestión nunca seleccionan el identificador de chat ni la huella del código.
 */
import { isRank } from '../../../shared/kernel/index.js';
import type { Rank, UserId } from '../../../shared/kernel/index.js';
import type { TransactionProvider } from '../../organization/index.js';
import type {
  AlertRecipientRecord,
  AlertRecipientStore,
  LinkedRecipient,
} from '../application/ports/alert-recipient-store.js';
import type { AlertRecipientStatus, SecurityAlertEventCode } from '../domain/alert-recipient.js';

interface RecipientRow {
  user_id: string;
  display_name: string;
  status: AlertRecipientStatus;
  event_codes: SecurityAlertEventCode[];
  link_expires_at: Date | null;
  linked_at: Date | null;
}

const RECIPIENT_COLUMNS = `alert_recipients.user_id,
       users.display_name,
       alert_recipients.status,
       alert_recipients.event_codes,
       alert_recipients.link_expires_at,
       alert_recipients.linked_at`;

const RECIPIENT_JOIN = `from alert_recipients
         join users
           on users.organization_id = alert_recipients.organization_id
          and users.id = alert_recipients.user_id`;

function toRecord(row: RecipientRow): AlertRecipientRecord {
  return {
    userId: row.user_id,
    displayName: row.display_name,
    status: row.status,
    eventCodes: row.event_codes,
    linkExpiresAt: row.link_expires_at,
    linkedAt: row.linked_at,
  };
}

export class PgAlertRecipientStore implements AlertRecipientStore {
  constructor(private readonly transactions: TransactionProvider) {}

  async list(): Promise<readonly AlertRecipientRecord[]> {
    const result = await this.transactions.current().query<RecipientRow>(
      `select ${RECIPIENT_COLUMNS}
         ${RECIPIENT_JOIN}
        where users.status = 'active'
        order by users.display_name, alert_recipients.user_id`,
    );
    return result.rows.map(toRecord);
  }

  async findForUpdate(userId: string): Promise<AlertRecipientRecord | null> {
    const result = await this.transactions.current().query<RecipientRow>(
      `select ${RECIPIENT_COLUMNS}
         ${RECIPIENT_JOIN}
        where alert_recipients.user_id = $1
          for update of alert_recipients`,
      [userId],
    );
    const row = result.rows[0];
    return row === undefined ? null : toRecord(row);
  }

  async startLink(userId: string, codeHash: Uint8Array, expiresAt: Date): Promise<void> {
    await this.transactions.current().query(
      `insert into alert_recipients (organization_id, user_id, status, link_code_hash, link_expires_at)
       values (nullif(current_setting('app.org_id', true), '')::uuid, $1, 'pending', $2, $3)
       on conflict (organization_id, user_id) do update
         set status = 'pending',
             chat_id = null,
             link_code_hash = excluded.link_code_hash,
             link_expires_at = excluded.link_expires_at,
             linked_at = null`,
      [userId, Buffer.from(codeHash), expiresAt],
    );
  }

  async unlink(userId: string): Promise<void> {
    await this.transactions.current().query(
      `update alert_recipients
          set status = 'unlinked', chat_id = null, link_code_hash = null,
              link_expires_at = null, linked_at = null
        where user_id = $1`,
      [userId],
    );
  }

  async setEventCodes(
    userId: string,
    eventCodes: readonly SecurityAlertEventCode[],
  ): Promise<void> {
    await this.transactions
      .current()
      .query('update alert_recipients set event_codes = $2::text[] where user_id = $1', [
        userId,
        [...eventCodes],
      ]);
  }

  async hasPendingLink(now: Date): Promise<boolean> {
    const result = await this.transactions.current().query<{ found: boolean }>(
      `select exists (
         select 1 from alert_recipients where status = 'pending' and link_expires_at > $1
       ) as found`,
      [now],
    );
    return result.rows[0]?.found === true;
  }

  async completeLink(codeHash: Uint8Array, chatId: string, now: Date): Promise<string | null> {
    // Una sola sentencia: el código se consume y el chat se vincula juntos, o no pasa nada. El chat ya vinculado
    // a otra persona no se roba, y quien dejó de estar activa no se vincula.
    const result = await this.transactions.current().query<{ user_id: string }>(
      `update alert_recipients
          set status = 'linked', chat_id = $2, link_code_hash = null, link_expires_at = null, linked_at = $3
        where status = 'pending'
          and link_code_hash = $1
          and link_expires_at > $3
          and exists (select 1 from users
                       where users.organization_id = alert_recipients.organization_id
                         and users.id = alert_recipients.user_id
                         and users.status = 'active')
          and not exists (select 1 from alert_recipients as other
                           where other.status = 'linked' and other.chat_id = $2)
      returning user_id`,
      [Buffer.from(codeHash), chatId, now],
    );
    return result.rows[0]?.user_id ?? null;
  }

  async listLinkedForEvent(eventCode: SecurityAlertEventCode): Promise<readonly LinkedRecipient[]> {
    // El rango es una red de seguridad: el permiso no se puede dar por debajo de Administrador, y la persona que
    // pierde el rol se desvincula en la siguiente pasada de `link-telegram-recipients` (COD-27); el envío comprueba además el permiso con el motor de
    // acceso. Un chat ilegible nunca se devuelve.
    const result = await this.transactions
      .current()
      .query<{ user_id: UserId; chat_id: string; rank: number }>(
        `select alert_recipients.user_id, alert_recipients.chat_id, users.rank
         from alert_recipients
         join users
           on users.organization_id = alert_recipients.organization_id
          and users.id = alert_recipients.user_id
        where alert_recipients.status = 'linked'
          and alert_recipients.chat_id is not null
          and $1 = any(alert_recipients.event_codes)
          and users.status = 'active'
          and users.rank <= 1
        order by alert_recipients.user_id`,
        [eventCode],
      );
    return result.rows.flatMap((row) =>
      isRank(row.rank) ? [{ userId: row.user_id, chatId: row.chat_id, rank: row.rank }] : [],
    );
  }

  async listLinkedRecipients(): Promise<
    readonly { readonly userId: UserId; readonly rank: Rank }[]
  > {
    const result = await this.transactions.current().query<{ user_id: UserId; rank: number }>(
      `select alert_recipients.user_id, users.rank
           from alert_recipients
           join users
             on users.organization_id = alert_recipients.organization_id
            and users.id = alert_recipients.user_id
          where alert_recipients.status = 'linked'
          order by alert_recipients.user_id`,
    );
    return result.rows.flatMap((row) =>
      isRank(row.rank) ? [{ userId: row.user_id, rank: row.rank }] : [],
    );
  }
}
