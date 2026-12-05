import { ROTATION_TASK_VIEWS, type RotationTask, type RotationTaskView } from '@iam/contracts';
import { Alert, Button, DataTable, EmptyState, PageHeader, type Column } from '@iam/ui';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useTableQuery, type TableSearch } from '../../../shared/api';
import { useMe } from '../../../shared/auth';
import { useDataTableLabels, useErrorMessage } from '../../../shared/i18n';
import { createRotationTasksFetcher, rotationTaskKeys } from '../api/rotation-tasks-api';

import {
  AssigneeCell,
  ClosedCell,
  CredentialCell,
  DueCell,
  PriorityCell,
  TriggerCell,
} from './task-cells';

/** Estado de la pantalla que vive en la URL (docs/frontend.md §6.2): la vista y el tamaño de página. */
export type RotationTasksSearch = Pick<TableSearch, 'limit'> & { view: RotationTaskView };

export type RotationTasksPageProps = {
  search: RotationTasksSearch;
  onSearchChange: (patch: Partial<RotationTasksSearch>) => void;
};

/**
 * Tareas de rotación: qué credenciales hay que renovar, por qué y para cuándo. Para quien recibe las
 * cuentas de una persona dada de baja es también su informe de baja. No se atiende aquí: la tarea se
 * cierra sola cuando se registra la contraseña nueva, así que cada fila lleva a su cuenta.
 */
export function RotationTasksPage({ search, onSearchChange }: RotationTasksPageProps) {
  const { t } = useTranslation('common');
  const labels = useDataTableLabels();
  const errorMessage = useErrorMessage();
  const timeZone = useMe()?.user.timezone;
  const { view, ...tableSearch } = search;
  // Un `fetchPage` por vista: la vista forma parte de la clave de la consulta.
  const fetchPage = useMemo(() => createRotationTasksFetcher(view), [view]);

  const table = useTableQuery<RotationTask>({
    queryKey: rotationTaskKeys.list(view),
    fetchPage,
    // `filter` no se envía (lo hace `fetchPage`): solo hace que cambiar de vista reinicie la pila de
    // cursores, porque un cursor de otra vista caducaría o mentiría.
    search: { ...tableSearch, filter: view },
    onSearchChange,
    // Se vuelve a esta pantalla después de cambiar una contraseña: la lista no puede mostrar la tarea
    // como abierta por una caché de 30 s.
    staleTime: 0,
  });

  // Un instante por render: la distancia relativa no necesita reloj propio, la fecha exacta va aparte.
  const now = new Date();
  const isClosedView = view === 'completed';

  const columns: Column<RotationTask>[] = [
    {
      id: 'credential',
      header: t('rotationTasks.col.credential'),
      cell: (row) => <CredentialCell task={row} />,
    },
    {
      id: 'trigger',
      header: t('rotationTasks.col.trigger'),
      cell: (row) => <TriggerCell task={row} />,
    },
    {
      id: 'priority',
      header: t('rotationTasks.col.priority'),
      cell: (row) => <PriorityCell priority={row.priority} />,
    },
    {
      id: 'due',
      header: t('rotationTasks.col.due'),
      cell: (row) => <DueCell task={row} timeZone={timeZone} now={now} />,
    },
    {
      id: 'assignee',
      header: t('rotationTasks.col.assignee'),
      cell: (row) => <AssigneeCell task={row} />,
    },
    ...(isClosedView
      ? [
          {
            id: 'closed',
            header: t('rotationTasks.col.closed'),
            cell: (row: RotationTask) => <ClosedCell task={row} timeZone={timeZone} />,
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        eyebrow={t('nav.group.vault')}
        title={t('rotationTasks.title')}
        description={t('rotationTasks.description')}
      />

      <Alert tone="info">{t('rotationTasks.note')}</Alert>

      <DataTable<RotationTask>
        caption={t('rotationTasks.caption')}
        columns={columns}
        rows={table.rows}
        getRowId={(row) => row.id}
        status={table.status}
        onSortChange={() => undefined}
        limit={table.limit}
        onLimitChange={table.onLimitChange}
        pagination={table.pagination}
        refreshing={table.refreshing}
        labels={labels}
        emptyState={
          <EmptyState
            title={t(`rotationTasks.empty.${view}.title`)}
            description={t(`rotationTasks.empty.${view}.description`)}
          />
        }
        errorState={{ message: errorMessage(table.error), onRetry: table.retry }}
        toolbar={
          <div
            role="group"
            aria-label={t('rotationTasks.views.label')}
            className="flex flex-wrap gap-2"
          >
            {ROTATION_TASK_VIEWS.map((option) => (
              <Button
                key={option}
                size="sm"
                variant={option === view ? 'primary' : 'secondary'}
                aria-pressed={option === view}
                className="rounded-full"
                onClick={() => {
                  onSearchChange({ view: option });
                }}
              >
                {t(`rotationTasks.views.${option}`)}
              </Button>
            ))}
          </div>
        }
      />
    </>
  );
}
