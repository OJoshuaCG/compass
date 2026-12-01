import {
  AUDIT_CATEGORIES,
  AUDIT_RANGES,
  type AuditCategory,
  type AuditEventView,
  type AuditRange,
} from '@iam/contracts';
import {
  Avatar,
  Button,
  DataTable,
  EmptyState,
  Eye,
  IconBubble,
  KeyRound,
  MonitorSmartphone,
  PageHeader,
  ScrollText,
  SearchInput,
  Share2,
  UserPlus,
  XCircle,
  type Column,
  type LucideIcon,
} from '@iam/ui';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useTableQuery, type TableSearch } from '../../../shared/api';
import { useMe, usePermission } from '../../../shared/auth';
import { useDataTableLabels, useErrorMessage } from '../../../shared/i18n';
import { formatDateTime, useDebouncedCommit } from '../../../shared/lib';
import { auditKeys, createAuditEventsFetcher } from '../api/audit-api';
import { eventCategory, shortHash } from '../model/audit-event-kind';

import { ChainStatus } from './chain-status';
import { EventDetailDialog } from './event-detail-dialog';
import { ResultLabel } from './result-label';
import { useEventText } from './use-event-text';

/** Estado de la pantalla que vive en la URL (docs/frontend.md §6.2). Sin `type` = todos los tipos. */
export type AuditSearch = Pick<TableSearch, 'limit' | 'q'> & {
  type?: AuditCategory | undefined;
  range: AuditRange;
};

export type AuditPageProps = {
  search: AuditSearch;
  onSearchChange: (patch: Partial<AuditSearch>) => void;
};

type EventStyle = { icon: LucideIcon; tone: 'accent' | 'success' | 'warning' | 'danger' };

/** Ícono y tono de cada tipo: el texto del evento siempre acompaña (el color no es el único canal). */
const KIND_STYLE: Record<AuditCategory | 'other', EventStyle> = {
  reveal: { icon: Eye, tone: 'warning' },
  totp: { icon: KeyRound, tone: 'accent' },
  share: { icon: Share2, tone: 'accent' },
  people: { icon: UserPlus, tone: 'success' },
  session: { icon: MonitorSmartphone, tone: 'accent' },
  denied: { icon: XCircle, tone: 'danger' },
  other: { icon: ScrollText, tone: 'accent' },
};

/**
 * Pantalla de auditoría: eventos reales de la organización (o del ámbito de quien consulta) del más
 * reciente al más antiguo, y, solo con `audit.read_all`, el estado de la cadena.
 */
export function AuditPage({ search, onSearchChange }: AuditPageProps) {
  const { t, i18n } = useTranslation('common');
  const labels = useDataTableLabels();
  const errorMessage = useErrorMessage();
  const eventText = useEventText();
  const me = useMe();
  // Solo comodidad: sin `audit.read_all` el servidor responde 403 a la cadena, así que ni se pide.
  const canReadChain = usePermission('audit.read_all');
  const timeZone = me?.user.timezone;
  const [openEvent, setOpenEvent] = useState<AuditEventView | null>(null);
  const { type, range, ...tableSearch } = search;
  // Un `fetchPage` por combinación: el tipo y el periodo forman parte de la clave de la consulta.
  const fetchPage = useMemo(() => createAuditEventsFetcher(type, range), [type, range]);

  const table = useTableQuery<AuditEventView>({
    queryKey: auditKeys.events(type, range),
    fetchPage,
    // `filter` no se envía (lo hace `fetchPage`): solo hace que el tipo y el periodo reinicien la
    // pila de cursores de `useTableQuery`, porque un cursor de otra vista caducaría o mentiría.
    search: { ...tableSearch, filter: `${type ?? 'all'}:${range}` },
    onSearchChange,
  });
  const [queryDraft, setQueryDraft] = useDebouncedCommit(table.q, table.onQueryChange);

  const when = (event: AuditEventView) => formatDateTime(event.createdAt, i18n.language, timeZone);

  const columns: Column<AuditEventView>[] = [
    {
      id: 'when',
      header: t('audit.col.when'),
      cell: (row) => <span className="whitespace-nowrap text-text-muted">{when(row)}</span>,
    },
    {
      id: 'actor',
      header: t('audit.col.actor'),
      cell: (row) => (
        <span className="flex items-center gap-2">
          <Avatar name={row.actor?.displayName ?? '?'} />
          <span className="font-semibold text-text">
            {row.actor?.displayName ?? t('audit.unknownActor')}
          </span>
        </span>
      ),
    },
    {
      id: 'event',
      header: t('audit.col.event'),
      cell: (row) => {
        const { icon: Icon, tone } = KIND_STYLE[eventCategory(row) ?? 'other'];
        const text = eventText(row);
        return (
          <span className="flex items-center gap-3">
            <IconBubble tone={tone} icon={<Icon className="size-4" />} className="size-8" />
            <span className="flex min-w-0 flex-col">
              <span className="break-words font-semibold text-text">{text.action}</span>
              {text.subject !== null ? (
                <span className="break-words text-text-muted">{text.subject}</span>
              ) : null}
            </span>
          </span>
        );
      },
    },
    {
      id: 'result',
      header: t('audit.col.result'),
      cell: (row) => <ResultLabel outcome={row.outcome} />,
    },
    {
      id: 'hash',
      header: t('audit.col.hash'),
      cell: (row) => (
        <code className="font-mono text-xs text-text-muted">#{shortHash(row.hash)}</code>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        eyebrow={t('nav.group.access')}
        title={t('audit.title')}
        description={t('audit.description')}
      />

      {canReadChain ? <ChainStatus /> : null}

      <DataTable<AuditEventView>
        caption={t('audit.caption')}
        columns={columns}
        rows={table.rows}
        getRowId={(row) => row.id}
        status={table.status}
        onSortChange={() => undefined}
        limit={table.limit}
        onLimitChange={table.onLimitChange}
        pagination={table.pagination}
        refreshing={table.refreshing}
        hasActiveFilters={table.q !== '' || type !== undefined}
        onClearFilters={() => {
          onSearchChange({ q: undefined, type: undefined });
        }}
        labels={labels}
        emptyState={<EmptyState title={t('audit.empty.title')} />}
        errorState={{ message: errorMessage(table.error), onRetry: table.retry }}
        rowActions={(row) => (
          <Button
            variant="secondary"
            size="sm"
            aria-haspopup="dialog"
            aria-label={t('audit.openLabel', { action: eventText(row).action, when: when(row) })}
            onClick={() => {
              setOpenEvent(row);
            }}
          >
            {t('audit.open')}
          </Button>
        )}
        toolbar={
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <SearchInput
                className="min-w-0 flex-1 basis-64"
                label={t('audit.search.label')}
                clearLabel={t('search.clear')}
                placeholder={t('audit.search.placeholder')}
                value={queryDraft}
                onValueChange={setQueryDraft}
              />
              <div
                role="group"
                aria-label={t('audit.range.label')}
                className="flex gap-1 rounded-md border border-border-input p-1"
              >
                {AUDIT_RANGES.map((option) => (
                  <Button
                    key={option}
                    size="sm"
                    variant={option === range ? 'primary' : 'ghost'}
                    aria-pressed={option === range}
                    onClick={() => {
                      onSearchChange({ range: option });
                    }}
                  >
                    {t(`audit.range.${option}`)}
                  </Button>
                ))}
              </div>
            </div>
            <div role="group" aria-label={t('audit.types.label')} className="flex flex-wrap gap-2">
              {[undefined, ...AUDIT_CATEGORIES].map((option) => (
                <Button
                  key={option ?? 'all'}
                  size="sm"
                  variant={option === type ? 'primary' : 'secondary'}
                  aria-pressed={option === type}
                  className="rounded-full"
                  onClick={() => {
                    onSearchChange({ type: option });
                  }}
                >
                  {t(`audit.types.${option ?? 'all'}`)}
                </Button>
              ))}
            </div>
          </div>
        }
      />

      {openEvent !== null ? (
        <EventDetailDialog
          event={openEvent}
          when={when(openEvent)}
          onClose={() => {
            setOpenEvent(null);
          }}
        />
      ) : null}
    </>
  );
}
