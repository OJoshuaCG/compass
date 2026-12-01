import type { AuditCategory } from '@iam/contracts';

import type { AuditReadScope } from '../../domain/audit-categories.js';
import type { AuditEvent } from '../../domain/audit-event.js';

export interface AuditEventReadQuery {
  readonly scope: AuditReadScope;
  readonly category: AuditCategory | null;
  /** Solo eventos creados desde este instante (inclusive). */
  readonly since: Date;
  /** Texto a buscar en el nombre de la persona o en la acción; `null` si no hay búsqueda. */
  readonly search: string | null;
  readonly limit: number;
  /** `seq` del último evento de la página anterior: la página nueva trae los anteriores a él. */
  readonly beforeSeq: bigint | null;
  /**
   * Si es `true`, resuelve también el nombre de cuentas y credenciales. Solo para quien lee toda la
   * auditoría: quien lee su ámbito puede no tener acceso a esa cuenta y no debe enterarse de su nombre.
   */
  readonly resolveVaultNames: boolean;
}

export interface AuditEventRow extends AuditEvent {
  readonly actorName: string | null;
  readonly targetName: string | null;
}

export interface AuditEventPage {
  readonly rows: readonly AuditEventRow[];
  /** `seq` del último evento de `rows` si hay más páginas; `null` en la última. */
  readonly nextBeforeSeq: bigint | null;
}

export interface AuditChainHead {
  /** `seq` del último evento de la organización (es también el número de eventos); `0n` si no hay. */
  readonly lastSeq: bigint;
  readonly lastHash: string | null;
  readonly lastEventAt: Date | null;
}

/**
 * Lectura de la bitácora para la pantalla de auditoría. Corre en la transacción en curso, con la
 * organización fijada por RLS: una persona de otra organización nunca ve estos eventos, aunque el
 * alcance se calcule mal.
 */
export interface AuditEventReader {
  list(query: AuditEventReadQuery): Promise<AuditEventPage>;
  chainHead(): Promise<AuditChainHead>;
}
