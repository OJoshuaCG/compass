/**
 * Invariantes de seguridad
 * - Todo corre en la transacción en curso: el aislamiento por filas limita las consultas a la organización
 *   fijada; la organización se toma de `app.org_id`, nunca de un parámetro del llamador.
 * - Las lecturas de gestión nunca seleccionan el identificador de chat ni la huella del código.
 */
import type { TransactionProvider } from '../../organization/index.js';
import type {
  AlertRecipientRecord,
  AlertRecipientStore,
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
}
