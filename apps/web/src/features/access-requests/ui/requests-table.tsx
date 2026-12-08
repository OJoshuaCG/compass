import type { AccessRequest, AccessRequestStatus } from '@iam/contracts';
import {
  Avatar,
  Button,
  DataTable,
  EmptyState,
  StatusBadge,
  type Column,
  type Status,
} from '@iam/ui';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useDataTableLabels } from '../../../shared/i18n';
import { formatDateTime, useClientPagination } from '../../../shared/lib';
import { DURATION_OPTIONS_MINUTES } from '../model/request-form';

const STATUS_TONE: Record<AccessRequestStatus, Status> = {
  pending: 'info',
  approved: 'success',
  denied: 'danger',
  cancelled: 'neutral',
  expired: 'warning',
};

export type RequestsTableProps = {
  /** `mine`: las propias, con Cancelar; `pending`: las de otras personas, con Aprobar y Rechazar. */
  variant: 'mine' | 'pending';
  requests: AccessRequest[];
  status: 'loading' | 'success' | 'error';
  /** Mensaje ya traducido del error de carga. */
  errorMessage: string;
  onRetry: () => void;
  /** Zona horaria del perfil, para las fechas. */
  timeZone: string | undefined;
  onCancel?: (request: AccessRequest) => void;
  onApprove?: (request: AccessRequest) => void;
  onDeny?: (request: AccessRequest) => void;
};

const NO_OP = () => undefined;

/**
 * Tabla estándar de solicitudes de acceso. Presentacional. El estado va como ícono más texto; el
 * motivo, que es texto libre de la persona, se pinta siempre como texto (nunca como HTML). El
 * listado llega completo, sin cursor: se pagina en memoria.
 */
export function RequestsTable({
  variant,
  requests,
  status,
  errorMessage,
  onRetry,
  timeZone,
  onCancel,
  onApprove,
  onDeny,
}: RequestsTableProps) {
  const { t, i18n } = useTranslation('accessRequests');
  const baseLabels = useDataTableLabels();
  const paging = useClientPagination(requests);

  const columns = useMemo<Column<AccessRequest>[]>(() => {
    const durationText = (minutes: number) =>
      (DURATION_OPTIONS_MINUTES as readonly number[]).includes(minutes)
        ? t(`duration.${String(minutes)}`)
        : t('duration.other', { minutes });
    const dateText = (iso: string) => (
      <span className="font-mono text-text-secondary">
        {formatDateTime(iso, i18n.language, timeZone)}
      </span>
    );
    const person: Column<AccessRequest> = {
      id: 'person',
      header: t('col.person'),
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={row.requesterName} />
          <span className="min-w-0 break-words font-medium text-text">{row.requesterName}</span>
        </span>
      ),
    };
    const account: Column<AccessRequest> = {
      id: 'account',
      header: t('col.account'),
      cell: (row) => <span className="break-words font-medium text-text">{row.accountName}</span>,
    };
    const level: Column<AccessRequest> = {
      id: 'level',
      header: t('col.level'),
      cell: (row) => t(`level.${row.level}`),
    };
    const duration: Column<AccessRequest> = {
      id: 'duration',
      header: t('col.duration'),
      cell: (row) => durationText(row.durationMinutes),
    };
    const createdAt: Column<AccessRequest> = {
      id: 'createdAt',
      header: t('col.createdAt'),
      cell: (row) => dateText(row.createdAt),
    };

    if (variant === 'pending') {
      return [
        person,
        account,
        level,
        duration,
        {
          id: 'reason',
          header: t('col.reason'),
          cell: (row) => (
            <span className="min-w-0 break-words text-text-secondary">{row.reason}</span>
          ),
        },
        createdAt,
      ];
    }
    return [
      account,
      level,
      duration,
      {
        id: 'status',
        header: t('col.status'),
        cell: (row) => (
          <StatusBadge status={STATUS_TONE[row.status]} label={t(`status.${row.status}`)} />
        ),
      },
      createdAt,
      {
        id: 'expiresAt',
        header: t('col.expiresAt'),
        cell: (row) => (row.expiresAt === null ? t('expires.none') : dateText(row.expiresAt)),
      },
    ];
  }, [i18n.language, t, timeZone, variant]);

  const prefix = variant === 'pending' ? 'pending' : 'mine';
  // Dos tablas en la misma pantalla: cada paginación lleva el nombre de su tabla para que los
  // puntos de referencia (`nav`) no se repitan.
  const labels = useMemo(
    () => ({
      ...baseLabels,
      pagination: {
        ...baseLabels.pagination,
        navigation: `${baseLabels.pagination.navigation}: ${t(`${prefix}.caption`)}`,
      },
    }),
    [baseLabels, prefix, t],
  );

  return (
    <DataTable<AccessRequest>
      caption={t(`${prefix}.caption`)}
      columns={columns}
      rows={paging.pageRows}
      getRowId={(row) => row.id}
      status={status}
      onSortChange={NO_OP}
      limit={paging.limit}
      onLimitChange={paging.onLimitChange}
      pagination={paging.pagination}
      labels={labels}
      emptyState={
        <EmptyState
          title={t(`${prefix}.empty.title`)}
          description={t(`${prefix}.empty.description`)}
        />
      }
      errorState={{ message: errorMessage, onRetry }}
      rowActions={(row) => {
        if (variant === 'mine') {
          if (row.status !== 'pending') return null;
          return (
            <span className="flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                aria-label={t('action.cancelLabel', { account: row.accountName })}
                onClick={() => {
                  onCancel?.(row);
                }}
              >
                {t('action.cancel')}
              </Button>
            </span>
          );
        }
        const labelValues = { person: row.requesterName, account: row.accountName };
        return (
          <span className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              aria-label={t('action.approveLabel', labelValues)}
              onClick={() => {
                onApprove?.(row);
              }}
            >
              {t('action.approve')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-label={t('action.denyLabel', labelValues)}
              onClick={() => {
                onDeny?.(row);
              }}
            >
              {t('action.deny')}
            </Button>
          </span>
        );
      }}
    />
  );
}
