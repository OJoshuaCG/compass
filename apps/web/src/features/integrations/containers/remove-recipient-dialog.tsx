import type { SecurityRecipient } from '@iam/contracts';
import { ConfirmDialog } from '@iam/ui';
import { useTranslation } from 'react-i18next';

import { ApiError, useAsyncAction, useRateLimitCooldown } from '../../../shared/api';
import { ErrorAlert } from '../../../shared/i18n';
import { removeSecurityRecipient } from '../api/integrations-api';

export type RemoveRecipientDialogProps = {
  recipient: SecurityRecipient;
  onClose: () => void;
  /** Éxito: el padre cierra el diálogo, avisa y recarga la lista. */
  onDone: () => void;
};

/** Confirmación antes de quitar a otra persona de los destinatarios (lo destructivo confirma). */
export function RemoveRecipientDialog({ recipient, onClose, onDone }: RemoveRecipientDialogProps) {
  const { t } = useTranslation(['integrations', 'common']);
  const action = useAsyncAction(() => removeSecurityRecipient(recipient.userId));
  const cooldown = useRateLimitCooldown(action.error);

  async function confirm() {
    if (cooldown.secondsLeft > 0) return;
    const result = await action.run();
    if (result.ok) {
      onDone();
      return;
    }
    // 404: ya no está (otra persona la quitó); el resultado buscado ya se dio.
    const alreadyGone = result.error instanceof ApiError && result.error.status === 404;
    if (alreadyGone) onDone();
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('recipients.remove.title', { ns: 'integrations', name: recipient.displayName })}
      description={t('recipients.remove.description', { ns: 'integrations' })}
      confirmLabel={t('recipients.remove.confirm', { ns: 'integrations' })}
      cancelLabel={t('actions.cancel', { ns: 'common' })}
      tone="danger"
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
