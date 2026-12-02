/**
 * Invariantes de seguridad
 * - Corre en la transacción en curso: RLS limita las cuentas a la organización fijada (`audit_events` y
 *   `rotation_tasks` tienen aislamiento por organización).
 * - Solo cuenta filas; nunca devuelve ni lee contenido de la auditoría (acciones y metadatos se usan solo para
 *   contar) ni de las tareas de rotación.
 */
import type { TransactionProvider } from '../../organization/index.js';
import type {
  DatabaseClockProbe,
  OperationalSignalReader,
} from '../application/ports/operational-signal-ports.js';

const LOGIN_FAILED_ACTION = 'auth.login_failed';
const DENIED_ACTION = 'authz.denied';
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
