/**
 * Invariantes de seguridad
 * - Todo corre en la transacción en curso: RLS limita las filas a la organización (y la consulta filtra además
 *   por ella de forma explícita).
 * - La lectura no devuelve secretos: solo ids, etiquetas, nombres de cuentas y personas, plazos y estados.
 * - Todo valor de quien consulta viaja como parámetro; los fragmentos de SQL que se concatenan son fijos.
 * - El cierre solo pasa tareas abiertas a `done` y no toca credenciales ni versiones de secretos.
 */
import {
  decodeKeysetCursor,
  isTimestampTextPart,
  isUuidPart,
  toKeysetPage,
} from '../../../shared/kernel/index.js';
import type { TransactionProvider } from '../../organization/index.js';
import type {
  RotationCompletion,
  RotationTaskCloser,
  RotationTaskPage,
  RotationTaskReadQuery,
  RotationTaskReader,
  RotationTaskRow,
} from '../application/ports/rotation-task-store.js';

const CURRENT_ORGANIZATION = "nullif(current_setting('app.org_id', true), '')::uuid";

interface TaskDbRow {
  id: string;
  credential_id: string;
  credential_label: string;
  account_id: string;
  account_name: string;
  trigger: RotationTaskRow['trigger'];
  triggered_by_id: string | null;
  triggered_by_name: string | null;
  assigned_to_id: string;
  assigned_to_name: string;
  priority: RotationTaskRow['priority'];
  status: RotationTaskRow['status'];
  due_at: Date;
  completed_at: Date | null;
  created_at: Date;
  due_at_text: string;
  completed_at_text: string | null;
}

/** Tareas abiertas: lo que todavía hay que atender. */
const OPEN_STATUSES = ['pending', 'in_progress'];

export class PgRotationTaskStore implements RotationTaskReader, RotationTaskCloser {
  constructor(private readonly transactions: TransactionProvider) {}

  async list(query: RotationTaskReadQuery): Promise<RotationTaskPage> {
    const params: unknown[] = [];
    const bind = (value: unknown): string => {
      params.push(value);
      return `$${String(params.length)}`;
    };
    const where = [`rt.organization_id = ${CURRENT_ORGANIZATION}`];
    if (query.scope.kind === 'assignee')
      where.push(`rt.assigned_to = ${bind(query.scope.userId)}::uuid`);

    // Pendientes y vencidas se ordenan por plazo (lo más urgente primero); las completadas, por cierre reciente.
    const completed = query.view === 'completed';
    if (completed) {
      where.push(`rt.status = 'done'`);
    } else {
      where.push(`rt.status = any(${bind(OPEN_STATUSES)}::text[])`);
      const now = bind(query.now);
      where.push(query.view === 'overdue' ? `rt.due_at < ${now}` : `rt.due_at >= ${now}`);
    }
    const sortColumn = completed ? 'rt.completed_at' : 'rt.due_at';
    const direction = completed ? 'desc' : 'asc';
    const comparison = completed ? '<' : '>';

    // Un cursor manipulado se ignora y devuelve la primera página; nunca llega a la base.
    const cursor = decodeKeysetCursor(query.cursor, [isTimestampTextPart, isUuidPart]);
    if (cursor !== null) {
      where.push(
        `(${sortColumn}, rt.id) ${comparison} (${bind(cursor[0])}::timestamptz, ${bind(cursor[1])}::uuid)`,
      );
    }
    const limit = bind(query.limit + 1);

    const result = await this.transactions.current().query<TaskDbRow>(
      `select rt.id, rt.credential_id, c.label as credential_label,
              c.account_id, a.display_name as account_name,
              rt.trigger, rt.triggered_by_user as triggered_by_id, tb.display_name as triggered_by_name,
              rt.assigned_to as assigned_to_id, asg.display_name as assigned_to_name,
              rt.priority, rt.status, rt.due_at, rt.completed_at, rt.created_at,
              rt.due_at::text as due_at_text, rt.completed_at::text as completed_at_text
         from rotation_tasks rt
         join credentials c on c.id = rt.credential_id and c.archived_at is null
         join accounts a on a.id = c.account_id and a.status = 'active'
         join users asg on asg.id = rt.assigned_to
         left join users tb on tb.id = rt.triggered_by_user
        where ${where.join('\n          and ')}
        order by ${sortColumn} ${direction}, rt.id ${direction}
        limit ${limit}`,
      params,
    );

    const page = toKeysetPage(result.rows, query.limit, (row) => [
      (completed ? row.completed_at_text : row.due_at_text) ?? row.due_at_text,
      row.id,
    ]);
    return { rows: page.rows.map(toRow), nextCursor: page.nextCursor };
  }

  async countOpenTasks(credentialId: string, completion: RotationCompletion): Promise<number> {
    const result = await this.transactions.current().query<{ total: string }>(
      `select count(*) as total
         from rotation_tasks rt
        where rt.organization_id = ${CURRENT_ORGANIZATION}
          and rt.credential_id = $1
          and rt.status in ('pending', 'in_progress')
          and ${closableBy(completion)}`,
      [credentialId],
    );
    return Number(result.rows[0]?.total ?? 0);
  }

  async completeOpenTasks(
    credentialId: string,
    completion: RotationCompletion,
    at: Date,
  ): Promise<number> {
    const result = await this.transactions.current().query(
      `update rotation_tasks rt
          set status = 'done', completed_at = $2
        where rt.organization_id = ${CURRENT_ORGANIZATION}
          and rt.credential_id = $1
          and rt.status in ('pending', 'in_progress')
          and ${closableBy(completion)}`,
      [credentialId, at],
    );
    return result.rowCount ?? 0;
  }
}

/**
 * Qué tareas atiende cada clase de versión nueva. Una contraseña nueva cierra las tareas de contraseña (todas menos las
 * de segundo factor expuesto). Un segundo factor nuevo y confirmado cierra solo las de segundo factor expuesto: la
 * semilla de una baja nunca salió de la bóveda (el servidor genera los códigos), salvo que se exportara. Fragmentos
 * fijos del código, nunca texto de quien consulta.
 */
function closableBy(completion: RotationCompletion): string {
  return completion === 'password'
    ? "rt.trigger <> 'totp_exported'"
    : "rt.trigger = 'totp_exported'";
}

function toRow(row: TaskDbRow): RotationTaskRow {
  return {
    id: row.id,
    credentialId: row.credential_id,
    credentialLabel: row.credential_label,
    accountId: row.account_id,
    accountName: row.account_name,
    trigger: row.trigger,
    triggeredById: row.triggered_by_id,
    triggeredByName: row.triggered_by_name,
    assignedToId: row.assigned_to_id,
    assignedToName: row.assigned_to_name,
    priority: row.priority,
    status: row.status,
    dueAt: row.due_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
  };
}
