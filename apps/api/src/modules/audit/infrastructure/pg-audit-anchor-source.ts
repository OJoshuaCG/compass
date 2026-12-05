/**
 * Invariantes de seguridad
 * - Solo lee: `audit_anchors` y `audit_events` con el rol de la aplicación, que no puede escribirlos de otro modo.
 * - Corre en la transacción en curso, con `app.org_id` fijado: el aislamiento por filas limita todo a esa
 *   organización, y la consulta de eventos la filtra además de forma explícita.
 * - Solo devuelve números y hashes en hexadecimal: nada de contenido de eventos.
 */
import type { TransactionProvider } from '../../organization/index.js';
import type { AuditAnchorLocalSource } from '../application/ports/audit-anchor-verification-ports.js';
import type { LocalAnchor } from '../domain/audit-anchor-verification.js';

const CURRENT_ORGANIZATION = "nullif(current_setting('app.org_id', true), '')::uuid";

export class PgAuditAnchorSource implements AuditAnchorLocalSource {
  constructor(private readonly transactions: TransactionProvider) {}

  async listRecentAnchors(limit: number): Promise<readonly LocalAnchor[]> {
    const result = await this.transactions.current().query<{
      manifest_number: string;
      manifest_hash: string;
      prev_manifest_hash: string;
      anchored_seq: string;
    }>(
      `select manifest_number::text as manifest_number,
              encode(manifest_hash, 'hex') as manifest_hash,
              encode(prev_manifest_hash, 'hex') as prev_manifest_hash,
              anchored_seq::text as anchored_seq
         from audit_anchors
        where organization_id = ${CURRENT_ORGANIZATION}
        order by manifest_number desc
        limit $1`,
      [limit],
    );
    return result.rows.map((row) => ({
      manifestNumber: BigInt(row.manifest_number),
      manifestHash: row.manifest_hash,
      prevManifestHash: row.prev_manifest_hash,
      anchoredSeq: BigInt(row.anchored_seq),
    }));
  }

  async firstEventAt(): Promise<Date | null> {
    const result = await this.transactions.current().query<{ created_at: Date }>(
      `select created_at
         from audit_events
        where organization_id = ${CURRENT_ORGANIZATION}
        order by seq asc
        limit 1`,
    );
    return result.rows[0]?.created_at ?? null;
  }

  async eventHashesAt(seqs: readonly bigint[]): Promise<ReadonlyMap<string, string>> {
    if (seqs.length === 0) return new Map();
    const result = await this.transactions.current().query<{ seq: string; hash: string }>(
      `select seq::text as seq, encode(hash, 'hex') as hash
         from audit_events
        where organization_id = ${CURRENT_ORGANIZATION}
          and seq = any($1::bigint[])`,
      [seqs.map((seq) => seq.toString())],
    );
    return new Map(result.rows.map((row) => [row.seq, row.hash]));
  }

  async headSeq(): Promise<bigint> {
    const result = await this.transactions.current().query<{ seq: string }>(
      `select seq::text as seq
         from audit_events
        where organization_id = ${CURRENT_ORGANIZATION}
        order by seq desc
        limit 1`,
    );
    const seq = result.rows[0]?.seq;
    return seq === undefined ? 0n : BigInt(seq);
  }
}
