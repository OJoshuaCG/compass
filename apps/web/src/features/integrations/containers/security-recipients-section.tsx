import type { SecurityRecipient } from '@iam/contracts';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardBody,
  DataTable,
  EmptyState,
  StatusBadge,
  type Column,
} from '@iam/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useDataTableLabels, ErrorAlert } from '../../../shared/i18n';
import { useClientPagination } from '../../../shared/lib';
import { useToast } from '../../../shared/toast';
import { integrationsKeys } from '../api/integrations-api';
import { SECURITY_EVENT_CODES } from '../model/security-recipients-model';
import { RemoveRecipientDialog } from './remove-recipient-dialog';
import { useSecurityRecipients } from './use-security-recipients';

const NO_OP = () => undefined;
const NO_RECIPIENTS: SecurityRecipient[] = [];

const STATUS_TONE = { linked: 'success', pending: 'warning', unlinked: 'neutral' } as const;

/** Destinatarios de los avisos de seguridad: quién está vinculado y cuántos eventos recibe. */
export function SecurityRecipientsSection() {
  const { t } = useTranslation(['integrations', 'common']);
  const queryClient = useQueryClient();
  const toast = useToast();
  const labels = useDataTableLabels();
  const query = useSecurityRecipients();
  const [toRemove, setToRemove] = useState<SecurityRecipient | undefined>(undefined);
  const recipients = query.data?.data ?? NO_RECIPIENTS;
  const paging = useClientPagination(recipients);

  const columns = useMemo<Column<SecurityRecipient>[]>(
    () => [
      {
        id: 'name',
        header: t('recipients.col.name', { ns: 'integrations' }),
        cell: (row) => (
          <span className="flex min-w-0 items-center gap-3">
            <Avatar name={row.displayName} />
            <span className="font-medium break-words text-text">{row.displayName}</span>
            {row.isSelf ? <Badge>{t('recipients.you', { ns: 'integrations' })}</Badge> : null}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('recipients.col.status', { ns: 'integrations' }),
        cell: (row) => (
          <StatusBadge
            status={STATUS_TONE[row.status]}
            label={t(`recipients.status.${row.status}`, { ns: 'integrations' })}
          />
        ),
      },
      {
        id: 'events',
        header: t('recipients.col.events', { ns: 'integrations' }),
        cell: (row) =>
          t('recipients.eventsCount', {
            ns: 'integrations',
            count: row.eventCodes.length,
            total: SECURITY_EVENT_CODES.length,
          }),
      },
    ],
    [t],
  );

  return (
    <section aria-labelledby="security-recipients-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="security-recipients-title" className="text-base font-medium text-text">
          {t('recipients.title', { ns: 'integrations' })}
        </h2>
        <p className="text-sm text-text-secondary">
          {t('recipients.description', { ns: 'integrations' })}
        </p>
      </div>
      <Card>
        <CardBody>
          {query.isError ? (
            <ErrorAlert
              error={query.error}
              onRetry={() => {
                void query.refetch();
              }}
            />
          ) : (
            <DataTable<SecurityRecipient>
              caption={t('recipients.caption', { ns: 'integrations' })}
              columns={columns}
              rows={paging.pageRows}
              getRowId={(row) => row.userId}
              status={query.isPending ? 'loading' : 'success'}
              onSortChange={NO_OP}
              limit={paging.limit}
              onLimitChange={paging.onLimitChange}
              pagination={paging.pagination}
              labels={labels}
              emptyState={
                <EmptyState
                  title={t('recipients.empty.title', { ns: 'integrations' })}
                  description={t('recipients.empty.description', { ns: 'integrations' })}
                />
              }
              rowActions={(row) =>
                row.isSelf ? null : (
                  <span className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={t('recipients.remove.label', {
                        ns: 'integrations',
                        name: row.displayName,
                      })}
                      onClick={() => {
                        setToRemove(row);
                      }}
                    >
                      {t('recipients.remove.action', { ns: 'integrations' })}
                    </Button>
                  </span>
                )
              }
            />
          )}
        </CardBody>
      </Card>
      {toRemove !== undefined ? (
        <RemoveRecipientDialog
          recipient={toRemove}
          onClose={() => {
            setToRemove(undefined);
          }}
          onDone={() => {
            setToRemove(undefined);
            toast.show(t('recipients.removed', { ns: 'integrations' }), 'success');
            void queryClient.invalidateQueries({
              queryKey: integrationsKeys.securityRecipients(),
            });
          }}
        />
      ) : null}
    </section>
  );
}
