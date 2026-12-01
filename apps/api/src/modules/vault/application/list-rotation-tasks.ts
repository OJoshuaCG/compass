/**
 * Tareas de rotación (governance §2.2) y, para las de una baja, el informe de baja de quien recibe la cuenta
 * (governance §2.4, paso 7): de quién vienen, qué credencial hay que cambiar y para cuándo.
 *
 * Invariantes de seguridad
 * - El permiso `rotation.manage` lo decide el motor de autorización; sin él, la negación se audita y no se lee nada.
 * - El alcance lo decide el servidor con el rango de quien consulta: Raíz y Administradores ven las tareas de toda
 *   la organización; el resto, solo las asignadas a su propia persona. Ningún parámetro de la petición lo amplía.
 * - No devuelve secretos: solo qué credencial, de qué cuenta, por qué y para cuándo. El informe por correo NO lleva
 *   nombres de cuentas ni de credenciales (regla de `notify-offboarding`): estos nombres solo salen por esta lectura
 *   autenticada.
 * - Leer no escribe un evento por consulta; las negaciones sí quedan auditadas.
 */
import type { Permission, RotationTask, RotationTaskView } from '@iam/contracts';

import { RANK } from '../../../shared/kernel/index.js';
import type { Clock } from '../../../shared/kernel/index.js';
import type { Authorizer } from '../../access/index.js';
import type { UnitOfWork } from '../../organization/index.js';
import type {
  RotationTaskReader,
  RotationTaskRow,
  RotationTaskScope,
} from './ports/rotation-task-store.js';

const ROTATION_PERMISSION: Permission = 'rotation.manage';
/** Rango máximo (inclusive) que ve las tareas de toda la organización: Raíz y Administradores. */
const MAX_RANK_WITH_ORGANIZATION_TASKS = RANK.ADMINISTRATOR;

export interface ListRotationTasksQuery {
  readonly view: RotationTaskView;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

export interface RotationTasksPageView {
  readonly tasks: readonly RotationTask[];
  readonly nextCursor: string | null;
}

export class ListRotationTasks {
  constructor(
    private readonly deps: {
      readonly uow: UnitOfWork;
      readonly authorizer: Pick<Authorizer, 'require' | 'requireActiveMember'>;
      readonly reader: RotationTaskReader;
      readonly clock: Clock;
    },
  ) {}

  execute(query: ListRotationTasksQuery): Promise<RotationTasksPageView> {
    const { uow, authorizer, reader, clock } = this.deps;
    return uow.run(async () => {
      await authorizer.require({ permission: ROTATION_PERMISSION });
      const actor = await authorizer.requireActiveMember();
      const scope: RotationTaskScope =
        actor.rank <= MAX_RANK_WITH_ORGANIZATION_TASKS
          ? { kind: 'organization' }
          : { kind: 'assignee', userId: actor.id };
      const now = clock.now();
      const page = await reader.list({
        scope,
        view: query.view,
        now,
        limit: query.limit,
        cursor: query.cursor ?? null,
      });
      return { tasks: page.rows.map((row) => toTask(row, now)), nextCursor: page.nextCursor };
    });
  }
}

function toTask(row: RotationTaskRow, now: Date): RotationTask {
  const isOpen = row.status === 'pending' || row.status === 'in_progress';
  return {
    id: row.id,
    credential: { id: row.credentialId, label: row.credentialLabel },
    account: { id: row.accountId, name: row.accountName },
    trigger: row.trigger,
    triggeredBy:
      row.triggeredById === null
        ? null
        : { id: row.triggeredById, displayName: row.triggeredByName ?? '' },
    assignedTo: { id: row.assignedToId, displayName: row.assignedToName },
    priority: row.priority,
    status: row.status,
    dueAt: row.dueAt.toISOString(),
    isOverdue: isOpen && row.dueAt.getTime() < now.getTime(),
    completedAt: row.completedAt === null ? null : row.completedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}
