/**
 * Invariantes de seguridad
 * - Corre en la transacción en curso: RLS limita las cuentas a la organización fijada (`audit_events` y
 *   `rotation_tasks` tienen aislamiento por organización).
 * - Solo cuenta filas; nunca devuelve ni lee contenido de la auditoría (acciones y metadatos se usan solo para
 *   contar) ni de las tareas de rotación.
 */
import type { TransactionProvider } from '../../organization/index.js';
import type {
  CriticalAuditEvent,
  CriticalEventCode,
  CriticalEventReader,
  DatabaseClockProbe,
  OperationalSignalReader,
} from '../application/ports/operational-signal-ports.js';

const LOGIN_FAILED_ACTION = 'auth.login_failed';
const DENIED_ACTION = 'authz.denied';
/**
 * Acción de auditoría de cada evento crítico (governance §1.5) con el resultado con que la API la registra. Casi
 * todas son `success`; superar el límite de revelaciones se registra como `denied` porque la revelación se niega
 * (`manage-credentials.ts`). Filtrar todo por `success` dejaría sin aviso justo ese evento.
 */
const CRITICAL_EVENTS: Readonly<
  Record<string, { code: CriticalEventCode; outcome: 'success' | 'denied' }>
> = {
  'share.emergency_granted': { code: 'emergency_access_granted', outcome: 'success' },
  'credential.totp_exported': { code: 'totp_exported', outcome: 'success' },
  'root_transfer.requested': { code: 'root_transfer', outcome: 'success' },
  'root_transfer.completed': { code: 'root_transfer', outcome: 'success' },
  'auth.emergency_code_used': { code: 'emergency_code_used', outcome: 'success' },
  'credential.reveal_limit_exceeded': { code: 'reveal_limit_exceeded', outcome: 'denied' },
};
const OPEN_ROTATION_STATUSES = ['pending', 'in_progress'];

export class PgOperationalSignalReader implements OperationalSignalReader {
  constructor(private readonly transactions: TransactionProvider) {}

  async countFailedLoginsSince(since: Date): Promise<number> {
    const result = await this.transactions.current().query<{ total: string }>(
      `select count(*)::text as total
         from audit_events
        where action = $1 and created_at >= $2`,
      [LOGIN_FAILED_ACTION, since],
    );
    return Number(result.rows[0]?.total ?? '0');
  }

  async countDenialsSince(since: Date): Promise<number> {
    // Una fila puede agrupar varias negaciones (`suppressedCount`): se cuenta cada una.
    const result = await this.transactions.current().query<{ total: string }>(
      `select coalesce(sum(1 + coalesce((metadata ->> 'suppressedCount')::int, 0)), 0)::text as total
         from audit_events
        where action = $1 and created_at >= $2`,
      [DENIED_ACTION, since],
    );
    return Number(result.rows[0]?.total ?? '0');
  }

  async countOverdueRotationTasks(now: Date): Promise<number> {
    const result = await this.transactions.current().query<{ total: string }>(
      `select count(*)::text as total
         from rotation_tasks
        where status = any($1::text[]) and due_at < $2`,
      [OPEN_ROTATION_STATUSES, now],
    );
    return Number(result.rows[0]?.total ?? '0');
  }
}

/** Hora de la base de datos en este instante (`clock_timestamp()`, no la del inicio de la transacción). */
export class PgDatabaseClockProbe implements DatabaseClockProbe {
  constructor(
    private readonly pool: { query: (sql: string) => Promise<{ rows: { now: Date }[] }> },
  ) {}

  async databaseNow(): Promise<Date> {
    const result = await this.pool.query('select clock_timestamp() as now');
    const row = result.rows[0];
    if (row === undefined) throw new Error('The database did not return its clock');
    return row.now;
  }
}

/**
 * Eventos críticos de la organización en curso (RLS). Lee solo id, acción y hora: el actor, el objetivo y los
 * metadatos de la auditoría no salen de la base de datos.
 */
export class PgCriticalEventReader implements CriticalEventReader {
  constructor(private readonly transactions: TransactionProvider) {}

  async listCriticalEventsSince(since: Date): Promise<readonly CriticalAuditEvent[]> {
    const transaction = this.transactions.current();
    // Dos corridas solapadas del vigilante se turnan por organización: la segunda espera a que la primera confirme
    // y entonces ve sus avisos. Sin esto, ambas verían el evento sin aviso y la Raíz lo recibiría dos veces.
    await transaction.query(
      `select pg_advisory_xact_lock(hashtext('critical-event-alerts:' || current_setting('app.org_id', true)))`,
    );
    const result = await transaction.query<{
      id: string;
      action: string;
      outcome: string;
      created_at: Date;
    }>(
      `select id, action, outcome, created_at
         from audit_events
        where action = any($1::text[]) and created_at >= $2
        order by created_at, id`,
      [Object.keys(CRITICAL_EVENTS), since],
    );
    return result.rows.flatMap((row) => {
      const critical = CRITICAL_EVENTS[row.action];
      if (critical?.outcome !== row.outcome) return [];
      return [{ auditEventId: row.id, code: critical.code, occurredAt: row.created_at }];
    });
  }
}
