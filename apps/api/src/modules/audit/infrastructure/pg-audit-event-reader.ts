/**
 * Invariantes de seguridad
 * - Solo lee: no escribe ni borra nada de la bitácora.
 * - Corre en la transacción en curso, con `app.org_id` fijado por el `UnitOfWork`. La consulta sobre
 *   `audit_events` filtra además por esa organización de forma explícita (usa el índice de la cadena) y
 *   RLS lo impone por debajo: dos defensas independientes. Las demás tablas que lee (personas, cuentas,
 *   comparticiones) se apoyan solo en RLS.
 * - El alcance `subtree` se arma en SQL: las personas del subárbol (cadena `managed_by`; `union` sin `all`
 *   corta cualquier ciclo) y el propio lector, lo hecho sobre ellas y lo hecho sobre los recursos que el
 *   lector gestiona (nivel MANAGE, vista `effective_access`). Los eventos sin persona quedan fuera.
 * - Todo valor de quien consulta viaja como parámetro; lo único que se concatena son fragmentos
 *   fijos del código. Los patrones de acción por categoría son constantes (`audit-categories.ts`).
 * - El nombre de cuentas y credenciales solo se resuelve si `resolveVaultNames` (quien lee toda la
 *   auditoría): a quien lee su ámbito no se le revela el nombre de una cuenta que quizá no ve.
 */
import { asOrganizationId, asUserId } from '../../../shared/kernel/index.js';
import type { TransactionProvider } from '../../organization/index.js';
import type {
  AuditChainHead,
  AuditEventPage,
  AuditEventReadQuery,
  AuditEventReader,
  AuditEventRow,
} from '../application/ports/audit-event-reader.js';
import {
  AUDIT_CATEGORY_ACTION_PATTERNS,
  AUDIT_NON_SUCCESS_OUTCOMES,
} from '../domain/audit-categories.js';
import type { AuditMetadata, AuditOutcome } from '../domain/audit-event.js';

const CURRENT_ORGANIZATION = "nullif(current_setting('app.org_id', true), '')::uuid";

interface EventRow {
  id: string;
  organization_id: string;
  seq: string;
  actor_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  outcome: string;
  reason_code: string | null;
  ip: string | null;
  request_id: string | null;
  metadata: AuditMetadata;
  prev_hash: string;
  hash: string;
  created_at: Date;
  actor_name: string | null;
  target_name: string | null;
}

/** Escapa `%`, `_` y `\` para que la búsqueda sea literal y no un patrón de quien consulta. */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (char) => `\\${char}`);

export class PgAuditEventReader implements AuditEventReader {
  constructor(private readonly transactions: TransactionProvider) {}

  async list(query: AuditEventReadQuery): Promise<AuditEventPage> {
    const params: unknown[] = [];
    const bind = (value: unknown): string => {
      params.push(value);
      return `$${String(params.length)}`;
    };

    const where = [
      `e.organization_id = ${CURRENT_ORGANIZATION}`,
      `e.created_at >= ${bind(query.since)}`,
    ];
    let scopeCte = '';
    if (query.scope.kind === 'subtree') {
      const reader = bind(query.scope.readerId);
      // «Sus recursos» (governance.md §1.3): lo que la persona gestiona, es decir, aquello sobre lo que tiene
      // nivel MANAGE (el «gestor de la cuenta» de governance.md §2). Solo los del propio lector, no los del subárbol.
      // Los eventos de correo entrante apuntan a un elemento o un recibo, no a la vista ni a la fuente: la lista
      // blanca de metadatos de esas acciones lleva `viewId` y `sourceId` (audit-actions.ts), y por ahí se enlazan.
      scopeCte = `with recursive subtree(id) as (
          select id from users where managed_by = ${reader}::uuid
          union
          select u.id from users u join subtree s on u.managed_by = s.id
        ), scope(id) as (
          select id from subtree union select ${reader}::uuid
        ), managed(resource_type, resource_id) as (
          select resource_type, resource_id from effective_access
           where user_id = ${reader}::uuid and level = 'MANAGE'
        )`;
      where.push(
        `(e.actor_id in (select id from scope)
          or (e.target_type = 'user' and e.target_id in (select id from scope))
          or (e.target_type in ('account', 'mail_source', 'mail_view')
              and exists (select 1 from managed m
                           where m.resource_type = e.target_type and m.resource_id = e.target_id))
          or (e.target_type = 'credential'
              and e.target_id in (select c.id from credentials c
                                    join managed m on m.resource_type = 'account'
                                                  and m.resource_id = c.account_id))
          or (e.target_type in ('inbound_item', 'inbound_receipt')
              and exists (select 1 from managed m
                           where (m.resource_type = 'mail_view'
                                  and m.resource_id::text = e.metadata ->> 'viewId')
                              or (m.resource_type = 'mail_source'
                                  and m.resource_id::text = e.metadata ->> 'sourceId'))))`,
      );
    }
    if (query.beforeSeq !== null) where.push(`e.seq < ${bind(query.beforeSeq.toString())}::bigint`);
    if (query.category === 'denied') {
      where.push(`e.outcome = any(${bind([...AUDIT_NON_SUCCESS_OUTCOMES])}::text[])`);
    } else if (query.category !== null) {
      where.push(
        `e.action like any(${bind([...AUDIT_CATEGORY_ACTION_PATTERNS[query.category]])}::text[])`,
      );
    }
    if (query.search !== null) {
      const pattern = bind(`%${escapeLike(query.search)}%`);
      where.push(
        `(a.display_name ilike ${pattern} escape '\\' or e.action ilike ${pattern} escape '\\')`,
      );
    }

    // Se pide una fila de más para saber si hay otra página sin contar toda la bitácora.
    const limit = bind(query.limit + 1);
    const vaultJoins = query.resolveVaultNames
      ? `left join accounts ta on e.target_type = 'account' and ta.id = e.target_id
         left join credentials tc on e.target_type = 'credential' and tc.id = e.target_id
         left join accounts tca on tca.id = tc.account_id`
      : '';
    const vaultNames = query.resolveVaultNames
      ? `when 'account' then ta.display_name
         when 'credential' then tca.display_name || ' · ' || tc.label`
      : '';

    const result = await this.transactions.current().query<EventRow>(
      `${scopeCte}
       select e.id, e.organization_id, e.seq::text as seq, e.actor_id, e.action, e.target_type,
              e.target_id, e.outcome, e.reason_code, host(e.ip) as ip, e.request_id, e.metadata,
              encode(e.prev_hash, 'hex') as prev_hash, encode(e.hash, 'hex') as hash, e.created_at,
              a.display_name as actor_name,
              case e.target_type when 'user' then tu.display_name ${vaultNames} end as target_name
         from audit_events e
         left join users a on a.id = e.actor_id
         left join users tu on e.target_type = 'user' and tu.id = e.target_id
         ${vaultJoins}
        where ${where.join('\n          and ')}
        order by e.seq desc
        limit ${limit}`,
      params,
    );

    const hasMore = result.rows.length > query.limit;
    const rows = result.rows.slice(0, query.limit).map(toEventRow);
    const last = rows.at(-1);
    return { rows, nextBeforeSeq: hasMore && last !== undefined ? last.seq : null };
  }

  async chainHead(): Promise<AuditChainHead> {
    const result = await this.transactions.current().query<{
      seq: string;
      hash: string;
      created_at: Date;
    }>(
      `select seq::text as seq, encode(hash, 'hex') as hash, created_at
         from audit_events
        where organization_id = ${CURRENT_ORGANIZATION}
        order by seq desc
        limit 1`,
    );
    const head = result.rows[0];
    if (head === undefined) return { lastSeq: 0n, lastHash: null, lastEventAt: null };
    return { lastSeq: BigInt(head.seq), lastHash: head.hash, lastEventAt: head.created_at };
  }
}

function toEventRow(row: EventRow): AuditEventRow {
  return {
    id: row.id,
    organizationId: asOrganizationId(row.organization_id),
    seq: BigInt(row.seq),
    actorId: row.actor_id === null ? null : asUserId(row.actor_id),
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    outcome: row.outcome as AuditOutcome,
    reasonCode: row.reason_code,
    ip: row.ip,
    requestId: row.request_id ?? '',
    metadata: row.metadata,
    prevHash: row.prev_hash,
    hash: row.hash,
    createdAt: row.created_at,
    actorName: row.actor_name,
    targetName: row.target_name,
  };
}
