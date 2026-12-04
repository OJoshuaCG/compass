/**
 * Invariantes de seguridad
 * - Todo corre en la transacción en curso: RLS limita las solicitudes a la organización.
 * - Las solicitudes no se borran: cada paso cambia `status` y conserva la fila (quién pidió, quién decidió y cuándo es
 *   dato forense).
 * - Quien aprueba solo ve las solicitudes de cuentas que gestiona hoy (`effective_access`, nivel MANAGE) y nunca las
 *   propias; el filtro vive en el SQL, no en la pantalla.
 * - Las consultas llevan parámetros enlazados; ningún valor se compone en el SQL.
 */
import type { AccessRequestStatus, ShareLevel } from '@iam/contracts';

import type { UserId } from '../../../shared/kernel/index.js';
import type { TransactionProvider } from '../../organization/index.js';
import type {
  AccessRequestRecord,
  AccessRequestRepository,
  AccessRequestView,
  NewAccessRequest,
} from '../application/ports/access-request-repository.js';

interface AccessRequestRow {
  id: string;
  account_id: string;
  requester_id: string;
  level: ShareLevel;
  reason: string;
  duration_minutes: string;
  status: AccessRequestStatus;
  decided_by: string | null;
  decided_at: Date | null;
  share_id: string | null;
  created_at: Date;
}

interface AccessRequestViewRow extends AccessRequestRow {
  account_name: string;
  requester_name: string;
  expires_at: Date | null;
}

const SECONDS_PER_MINUTE = 60;

const RECORD_COLUMNS = `r.id, r.account_id, r.requester_id, r.level, r.reason,
       (extract(epoch from r.duration) / ${String(SECONDS_PER_MINUTE)})::text as duration_minutes,
       r.status, r.decided_by, r.decided_at, r.share_id, r.created_at`;

const VIEW_COLUMNS = `${RECORD_COLUMNS}, a.display_name as account_name, u.display_name as requester_name,
       s.expires_at`;

const VIEW_JOINS = `join accounts a on a.id = r.account_id
       join users u on u.id = r.requester_id
       left join shares s on s.id = r.share_id`;

const toRecord = (row: AccessRequestRow): AccessRequestRecord => ({
  id: row.id,
  accountId: row.account_id,
  requesterId: row.requester_id,
  level: row.level,
  reason: row.reason,
  durationMinutes: Number(row.duration_minutes),
  status: row.status,
  decidedBy: row.decided_by,
  decidedAt: row.decided_at,
  shareId: row.share_id,
  createdAt: row.created_at,
});

const toView = (row: AccessRequestViewRow): AccessRequestView => ({
  ...toRecord(row),
  accountName: row.account_name,
  requesterName: row.requester_name,
  expiresAt: row.expires_at,
});

export class PgAccessRequestRepository implements AccessRequestRepository {
  constructor(private readonly transactions: TransactionProvider) {}

  async insert(request: NewAccessRequest): Promise<void> {
    await this.transactions.current().query(
      `insert into access_requests (id, organization_id, requester_id, account_id, level, reason, duration)
       values ($1, nullif(current_setting('app.org_id', true), '')::uuid, $2, $3, $4, $5,
               make_interval(mins => $6::int))`,
      [
        request.id,
        request.requesterId,
        request.accountId,
        request.level,
        request.reason,
        request.durationMinutes,
      ],
    );
  }

  async findByIdForUpdate(id: string): Promise<AccessRequestRecord | null> {
    const result = await this.transactions
      .current()
      .query<AccessRequestRow>(
        `select ${RECORD_COLUMNS} from access_requests r where r.id = $1 for update`,
        [id],
      );
    const row = result.rows[0];
    return row === undefined ? null : toRecord(row);
  }

  async findPending(accountId: string, requesterId: string): Promise<AccessRequestRecord | null> {
    const result = await this.transactions.current().query<AccessRequestRow>(
      `select ${RECORD_COLUMNS} from access_requests r
        where r.account_id = $1 and r.requester_id = $2 and r.status = 'pending'`,
      [accountId, requesterId],
    );
    const row = result.rows[0];
    return row === undefined ? null : toRecord(row);
  }

  async listByRequester(requesterId: string, limit: number): Promise<readonly AccessRequestView[]> {
    const result = await this.transactions.current().query<AccessRequestViewRow>(
      `select ${VIEW_COLUMNS} from access_requests r ${VIEW_JOINS}
        where r.requester_id = $1
        order by r.created_at desc, r.id desc
        limit $2`,
      [requesterId, limit],
    );
    return result.rows.map(toView);
  }

  async listPendingForApprover(
    approverId: string,
    limit: number,
  ): Promise<readonly AccessRequestView[]> {
    const result = await this.transactions.current().query<AccessRequestViewRow>(
      `select ${VIEW_COLUMNS} from access_requests r ${VIEW_JOINS}
        where r.status = 'pending'
          and r.requester_id <> $1
          and a.status = 'active'
          and exists (
            select 1 from effective_access ea
             where ea.resource_type = 'account' and ea.resource_id = r.account_id
               and ea.user_id = $1 and ea.level = 'MANAGE')
        order by r.created_at, r.id
        limit $2`,
      [approverId, limit],
    );
    return result.rows.map(toView);
  }

  async findViewById(id: string): Promise<AccessRequestView | null> {
    const result = await this.transactions
      .current()
      .query<AccessRequestViewRow>(
        `select ${VIEW_COLUMNS} from access_requests r ${VIEW_JOINS} where r.id = $1`,
        [id],
      );
    const row = result.rows[0];
    return row === undefined ? null : toView(row);
  }

  async markApproved(
    id: string,
    decidedBy: UserId,
    decidedAt: Date,
    shareId: string,
  ): Promise<void> {
    await this.transactions.current().query(
      `update access_requests
          set status = 'approved', decided_by = $2, decided_at = $3, share_id = $4
        where id = $1`,
      [id, decidedBy, decidedAt, shareId],
    );
  }

  async markDenied(id: string, decidedBy: UserId, decidedAt: Date): Promise<void> {
    await this.transactions
      .current()
      .query(
        `update access_requests set status = 'denied', decided_by = $2, decided_at = $3 where id = $1`,
        [id, decidedBy, decidedAt],
      );
  }

  async markCancelled(id: string): Promise<void> {
    await this.transactions
      .current()
      .query(`update access_requests set status = 'cancelled' where id = $1`, [id]);
  }

  async markExpired(now: Date): Promise<readonly AccessRequestRecord[]> {
    const result = await this.transactions.current().query<AccessRequestRow>(
      `update access_requests r
          set status = 'expired'
         from shares s
        where s.id = r.share_id
          and r.status = 'approved'
          and s.expires_at is not null
          and s.expires_at <= $1
        returning ${RECORD_COLUMNS}`,
      [now],
    );
    return result.rows.map(toRecord);
  }
}
