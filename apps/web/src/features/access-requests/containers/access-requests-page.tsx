import type { AccessRequest } from '@iam/contracts';
import { Card, CardBody, CardHeader, PageHeader, Spinner } from '@iam/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ApiError } from '../../../shared/api';
import { useMe, usePermission } from '../../../shared/auth';
import { useErrorMessage } from '../../../shared/i18n';
import { useLazyCatalog } from '../../../shared/i18n/use-lazy-catalog';
import { useToast } from '../../../shared/toast';
import {
  accessRequestsKeys,
  fetchMyAccessRequests,
  fetchPendingAccessRequests,
  type AccessRequestDecision,
} from '../api/access-requests-api';
import { RequestsTable } from '../ui/requests-table';

import { DecideRequestDialog } from './decide-request-dialog';
import { RequestAccessForm } from './request-access-form';

type DialogState = { request: AccessRequest; decision: AccessRequestDecision } | null;

/**
 * Container de `/access-requests` (docs/business/governance.md §4): pedir acceso temporal, ver las
 * solicitudes propias y, con el permiso `access_request.approve`, decidir las ajenas. El permiso
 * solo decide si se pide la lista y se pinta la sección (comodidad); si `pending` responde 403 la
 * sección se omite sin mostrar error, porque el servidor decide siempre.
 */
export function AccessRequestsPage() {
  const catalogReady = useLazyCatalog('accessRequests');
  const { t } = useTranslation(['accessRequests', 'common']);
  const errorMessage = useErrorMessage();
  const queryClient = useQueryClient();
  const toast = useToast();
  const timeZone = useMe()?.user.timezone;
  const canApprove = usePermission('access_request.approve');
  const [dialog, setDialog] = useState<DialogState>(null);

  const mineQuery = useQuery({
    queryKey: accessRequestsKeys.mine(),
    queryFn: ({ signal }) => fetchMyAccessRequests(signal),
    staleTime: 0,
  });
  const pendingQuery = useQuery({
    queryKey: accessRequestsKeys.pending(),
    queryFn: ({ signal }) => fetchPendingAccessRequests(signal),
    staleTime: 0,
    enabled: canApprove,
    retry: false,
  });

  if (!catalogReady) return <Spinner label={t('state.loading', { ns: 'common' })} />;

  const isPendingForbidden =
    pendingQuery.error instanceof ApiError && pendingQuery.error.status === 403;
  const showPendingSection = canApprove && !isPendingForbidden;

  const reloadBoth = () => {
    void queryClient.invalidateQueries({ queryKey: accessRequestsKeys.all });
  };
  const tableStatus = (query: { isPending: boolean; isError: boolean }) =>
    query.isPending ? 'loading' : query.isError ? 'error' : 'success';

  return (
    <>
      <PageHeader
        eyebrow={t('nav.group.vault', { ns: 'common' })}
        title={t('title', { ns: 'accessRequests' })}
        description={t('description', { ns: 'accessRequests' })}
      />
      <Card>
        <CardHeader>
          <h2 className="text-lg font-semibold text-text">
            {t('request.title', { ns: 'accessRequests' })}
          </h2>
        </CardHeader>
        <CardBody>
          <RequestAccessForm
            onCreated={() => {
              toast.show(t('request.toast', { ns: 'accessRequests' }), 'success');
              reloadBoth();
            }}
          />
        </CardBody>
      </Card>
      <section aria-labelledby="access-requests-mine" className="flex min-w-0 flex-col gap-3">
        <h2 id="access-requests-mine" className="text-lg font-semibold text-text">
          {t('mine.title', { ns: 'accessRequests' })}
        </h2>
        <RequestsTable
          variant="mine"
          requests={mineQuery.data ?? []}
          status={tableStatus(mineQuery)}
          errorMessage={errorMessage(mineQuery.error)}
          onRetry={() => {
            void mineQuery.refetch();
          }}
          timeZone={timeZone}
          onCancel={(request) => {
            setDialog({ request, decision: 'cancel' });
          }}
        />
      </section>
      {showPendingSection ? (
        <section aria-labelledby="access-requests-pending" className="flex min-w-0 flex-col gap-3">
          <h2 id="access-requests-pending" className="text-lg font-semibold text-text">
            {t('pending.title', { ns: 'accessRequests' })}
          </h2>
          <RequestsTable
            variant="pending"
            requests={pendingQuery.data ?? []}
            status={tableStatus(pendingQuery)}
            errorMessage={errorMessage(pendingQuery.error)}
            onRetry={() => {
              void pendingQuery.refetch();
            }}
            timeZone={timeZone}
            onApprove={(request) => {
              setDialog({ request, decision: 'approve' });
            }}
            onDeny={(request) => {
              setDialog({ request, decision: 'deny' });
            }}
          />
        </section>
      ) : null}
      {dialog !== null ? (
        <DecideRequestDialog
          request={dialog.request}
          decision={dialog.decision}
          onClose={() => {
            setDialog(null);
          }}
          onDone={() => {
            toast.show(t(`${dialog.decision}.toast`, { ns: 'accessRequests' }), 'success');
            setDialog(null);
            reloadBoth();
          }}
        />
      ) : null}
    </>
  );
}
