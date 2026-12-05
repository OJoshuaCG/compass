import type {
  AuditCategory,
  AuditChainSummary,
  AuditEventView,
  AuditRange,
  Permission,
} from '@iam/contracts';

import {
  decodeKeysetCursor,
  encodeKeysetCursor,
  type Clock,
  type UserId,
} from '../../../shared/kernel/index.js';
import type { UnitOfWork } from '../../organization/index.js';
import type { AuditReadScope } from '../domain/audit-categories.js';
import type { AuditEventReader, AuditEventRow } from './ports/audit-event-reader.js';

/** Lo que la lectura de auditoría necesita del motor de autorización (módulo de acceso). */
export interface AuditReadAuthorizer {
  /** Devuelve a la persona activa de la organización del contexto o lanza la negación ya auditada. */
  requireActiveMember(): Promise<{ readonly id: UserId }>;
  /** Permisos efectivos, sin decidir ni auditar. */
  actorPermissions(): Promise<ReadonlySet<Permission>>;
  /** Decide y audita la negación; lanza el error de dominio si no está permitido. */
  require(request: { readonly permission: Permission }): Promise<unknown>;
}

export interface ReadAuditEventsQuery {
  readonly category?: AuditCategory | undefined;
  readonly range: AuditRange;
  readonly search?: string | undefined;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

export interface AuditEventsPageView {
  readonly events: readonly AuditEventView[];
  readonly nextCursor: string | null;
}

const RANGE_MS: Readonly<Record<AuditRange, number>> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

/**
 * `seq` es un `bigint` positivo. Se aceptan 18 dígitos como máximo: con 19 se podría pasar del tope de `bigint`
 * (9223372036854775807) y la base lanzaría un error en vez de que el cursor se ignore.
 */
const isSequencePart = (part: string): boolean => /^[1-9]\d{0,17}$/.test(part);

const READ_ALL: Permission = 'audit.read_all';
const READ_SCOPE: Permission = 'audit.read_scope';

/**
 * Lectura de la bitácora de auditoría (governance.md §1.3).
 *
 * Invariantes de seguridad
 * - El alcance lo decide el servidor con los permisos efectivos, nunca un parámetro de la petición:
 *   `audit.read_all` ve toda la organización y `audit.read_scope` solo a sí misma, a su subárbol y lo que gestiona.
 * - Sin ninguno de los dos permisos, la negación se audita (motor de autorización) y no se lee nada.
 * - Quien solo lee su ámbito no recibe el nombre de cuentas ni credenciales: puede no tener acceso a ellas.
 * - El resumen de la cadena (último hash) es información de toda la organización: exige `audit.read_all`.
 * - Leer no escribe un evento por consulta (sería ruido que desplaza lo que importa); lo que sí queda
 *   registrado son las negaciones. La exportación, que sí saca datos, es trabajo aparte.
 */
export class ReadAuditEvents {
  constructor(
    private readonly deps: {
      readonly reader: AuditEventReader;
      readonly uow: UnitOfWork;
      readonly authorizer: AuditReadAuthorizer;
      readonly clock: Clock;
    },
  ) {}

  list(query: ReadAuditEventsQuery): Promise<AuditEventsPageView> {
    const { reader, uow, clock } = this.deps;
    return uow.run(async () => {
      const scope = await this.resolveScope();
      const cursor = decodeKeysetCursor(query.cursor ?? null, [isSequencePart]);
      const search = query.search?.trim() ?? '';
      const page = await reader.list({
        scope,
        category: query.category ?? null,
        since: new Date(clock.now().getTime() - RANGE_MS[query.range]),
        search: search === '' ? null : search,
        limit: query.limit,
        beforeSeq: cursor === null ? null : BigInt(cursor[0] ?? '0'),
        resolveVaultNames: scope.kind === 'organization',
      });
      return {
        events: page.rows.map(toEventView),
        nextCursor:
          page.nextBeforeSeq === null ? null : encodeKeysetCursor([String(page.nextBeforeSeq)]),
      };
    });
  }

  chainSummary(): Promise<AuditChainSummary> {
    const { reader, uow, authorizer } = this.deps;
    return uow.run(async () => {
      await authorizer.requireActiveMember();
      await authorizer.require({ permission: READ_ALL });
      const head = await reader.chainHead();
      return {
        totalEvents: String(head.lastSeq),
        lastHash: head.lastHash,
        lastEventAt: head.lastEventAt === null ? null : head.lastEventAt.toISOString(),
      };
    });
  }

  private async resolveScope(): Promise<AuditReadScope> {
    const { authorizer } = this.deps;
    const member = await authorizer.requireActiveMember();
    const permissions = await authorizer.actorPermissions();
    if (permissions.has(READ_ALL)) return { kind: 'organization' };
    if (permissions.has(READ_SCOPE)) return { kind: 'subtree', readerId: member.id };
    // Sin permiso: el motor audita la negación y lanza. Si por una carrera concediera el permiso entre
    // las dos lecturas, se lee solo el ámbito propio: nunca se amplía por haber preguntado dos veces.
    await authorizer.require({ permission: READ_SCOPE });
    return { kind: 'subtree', readerId: member.id };
  }
}

function toEventView(row: AuditEventRow): AuditEventView {
  return {
    id: row.id,
    seq: String(row.seq),
    createdAt: row.createdAt.toISOString(),
    action: row.action,
    outcome: row.outcome,
    reasonCode: row.reasonCode,
    actor: row.actorId === null ? null : { id: row.actorId, displayName: row.actorName ?? '' },
    targetType: row.targetType,
    targetId: row.targetId,
    targetName: row.targetName,
    ip: row.ip,
    // El dominio guarda `''` cuando el evento no trae identificador de petición.
    requestId: row.requestId === '' ? null : row.requestId,
    metadata: { ...row.metadata },
    prevHash: row.prevHash,
    hash: row.hash,
  };
}
