import type { AccessRequest } from '@iam/contracts';
import { ConfirmDialog } from '@iam/ui';
import { useTranslation } from 'react-i18next';

import { useAsyncAction, useRateLimitCooldown } from '../../../shared/api';
import { ErrorAlert } from '../../../shared/i18n';
import { decideAccessRequest, type AccessRequestDecision } from '../api/access-requests-api';
import { DURATION_OPTIONS_MINUTES } from '../model/request-form';

export type DecideRequestDialogProps = {
  request: AccessRequest;
  decision: AccessRequestDecision;
  onClose: () => void;
  /** Éxito: el padre cierra el diálogo, avisa y recarga las dos listas. */
  onDone: () => void;
};

/**
 * Confirmación breve antes de cancelar, aprobar o rechazar una solicitud. Si el servidor la
 * rechaza (ya no está pendiente, es la propia, sin permiso), el error traducido se muestra aquí.
 */
export function DecideRequestDialog({
  request,
  decision,
  onClose,
  onDone,
}: DecideRequestDialogProps) {
  const { t } = useTranslation(['accessRequests', 'common']);
  const action = useAsyncAction(() => decideAccessRequest(request, decision));
  const cooldown = useRateLimitCooldown(action.error);

  async function confirm() {
    if (cooldown.secondsLeft > 0) return;
    const result = await action.run();
    if (result.ok) onDone();
  }

  const isKnownDuration = (DURATION_OPTIONS_MINUTES as readonly number[]).includes(
    request.durationMinutes,
  );
  const durationText = isKnownDuration
    ? t(`duration.${String(request.durationMinutes)}`, { ns: 'accessRequests' })
    : t('duration.other', { ns: 'accessRequests', minutes: request.durationMinutes });
  const values = {
    ns: 'accessRequests',
    person: request.requesterName,
    account: request.accountName,
    level: t(`level.${request.level}`, { ns: 'accessRequests' }),
    duration: durationText,
  };

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t(`${decision}.title`, values)}
      description={t(`${decision}.description`, values)}
      confirmLabel={t(`${decision}.confirm`, values)}
      cancelLabel={
        decision === 'cancel'
          ? t('cancel.keep', { ns: 'accessRequests' })
          : t('actions.cancel', { ns: 'common' })
      }
      tone={decision === 'approve' ? 'default' : 'danger'}
      loading={action.pending}
      confirmDisabled={cooldown.secondsLeft > 0}
      onConfirm={() => {
        void confirm();
      }}
    >
      {action.error !== undefined ? (
        <ErrorAlert error={action.error} secondsLeft={cooldown.secondsLeft} />
      ) : null}
    </ConfirmDialog>
  );
}
