import type { RotationTask } from '@iam/contracts';
import { Avatar, Badge, Clock, StatusBadge, type Status } from '@iam/ui';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { formatDateTime } from '../../../shared/lib';
import { formatRelativeDistance } from '../model/relative-time';

/** La prioridad lleva ícono y texto (el color nunca es el único canal): `StatusBadge` ya los une. */
const PRIORITY_STATUS: Record<RotationTask['priority'], Status> = {
  high: 'warning',
  normal: 'info',
  low: 'neutral',
};

export function CredentialCell({ task }: { task: RotationTask }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="font-semibold text-text">{task.credential.label}</span>
      {/* Es el camino a donde se cambia la contraseña: la tarea se cierra sola al registrarla. */}
      <Link
        to="/accounts/$accountId/credentials"
        params={{ accountId: task.account.id }}
        className="text-text-secondary hover:text-accent hover:underline"
      >
        {task.account.name}
      </Link>
    </span>
  );
}

/** De dónde viene la tarea: para una baja es la persona que se fue (el informe de baja). */
export function TriggerCell({ task }: { task: RotationTask }) {
  const { t } = useTranslation('common');
  const person = task.triggeredBy?.displayName;
  if (task.trigger === 'user_deactivated') {
    return (
      <span className="font-medium text-text">
        {person !== undefined
          ? t('rotationTasks.trigger.user_deactivated', { name: person })
          : t('rotationTasks.trigger.user_deactivated_unknown')}
      </span>
    );
  }
  return (
    <span className="flex min-w-0 flex-col">
      <span className="font-medium text-text">{t(`rotationTasks.trigger.${task.trigger}`)}</span>
      {person !== undefined ? (
        <span className="text-text-muted">{t('rotationTasks.triggeredBy', { name: person })}</span>
      ) : null}
    </span>
  );
}

export function PriorityCell({ priority }: { priority: RotationTask['priority'] }) {
  const { t } = useTranslation('common');
  return (
    <StatusBadge
      status={PRIORITY_STATUS[priority]}
      label={t(`rotationTasks.priority.${priority}`)}
    />
  );
}

export type DueCellProps = {
  task: RotationTask;
  timeZone: string | undefined;
  now: Date;
};

/** Plazo exacto (en la zona de la persona), distancia relativa y, si ya pasó, la etiqueta «Vencida». */
export function DueCell({ task, timeZone, now }: DueCellProps) {
  const { t, i18n } = useTranslation('common');
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <span className="whitespace-nowrap font-mono text-xs text-text">
        {formatDateTime(task.dueAt, i18n.language, timeZone)}
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-text-muted">
          {formatRelativeDistance(task.dueAt, now, i18n.language)}
        </span>
        {task.isOverdue ? (
          <Badge tone="danger">
            <Clock aria-hidden="true" className="size-3.5" />
            {t('rotationTasks.overdueBadge')}
          </Badge>
        ) : null}
      </span>
    </span>
  );
}

export function AssigneeCell({ task }: { task: RotationTask }) {
  return (
    <span className="flex items-center gap-2">
      <Avatar name={task.assignedTo.displayName} />
      <span className="font-medium text-text">{task.assignedTo.displayName}</span>
    </span>
  );
}

/** Fecha de cierre; una tarea cancelada sin fecha lo dice con texto en lugar de quedar en blanco. */
export function ClosedCell({
  task,
  timeZone,
}: {
  task: RotationTask;
  timeZone: string | undefined;
}) {
  const { t, i18n } = useTranslation('common');
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <span className="whitespace-nowrap font-mono text-xs text-text">
        {task.completedAt !== null
          ? formatDateTime(task.completedAt, i18n.language, timeZone)
          : t('rotationTasks.noClosedDate')}
      </span>
      {task.status === 'cancelled' ? <Badge>{t('rotationTasks.cancelled')}</Badge> : null}
    </span>
  );
}
