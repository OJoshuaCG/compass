import {
  EMERGENCY_ACCESS_DURATION_MINUTES,
  EMERGENCY_ACCESS_REASON_MAX_LENGTH,
  emergencyAccessRequestSchema,
  type AccountListItem,
  type EmergencyAccessRequest,
} from '@iam/contracts';
import { Alert, Button, Dialog, FormField, Input } from '@iam/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { useAsyncAction, useRateLimitCooldown } from '../../../shared/api';
import { useMe } from '../../../shared/auth';
import { ErrorAlert, useValidationMessage } from '../../../shared/i18n';
import { formatDateTime } from '../../../shared/lib';
import { requestEmergencyAccess } from '../api/accounts-api';

export type EmergencyAccessDialogProps = {
  account: Pick<AccountListItem, 'id' | 'displayName'>;
  onClose: () => void;
  /** Éxito: recibe el aviso ya traducido; el padre cierra y recarga los listados. */
  onDone: (message: string) => void;
};

/**
 * Acceso de emergencia (COD-14): se concede VIEW a la cuenta por una hora. Pide un motivo escrito; la reautenticación
 * la gestiona el cliente HTTP (abre su diálogo y reintenta una vez). Dice claro que queda en la auditoría y que se
 * avisa a quienes gestionan la cuenta: no hay accesos silenciosos. El servidor decide siempre.
 */
export function EmergencyAccessDialog({ account, onClose, onDone }: EmergencyAccessDialogProps) {
  const { t, i18n } = useTranslation(['accounts', 'common']);
  const timeZone = useMe()?.user.timezone;
  const validationMessage = useValidationMessage();
  const action = useAsyncAction((request: EmergencyAccessRequest) =>
    requestEmergencyAccess(account.id, request.reason),
  );
  const cooldown = useRateLimitCooldown(action.error);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<EmergencyAccessRequest>({
    resolver: zodResolver(emergencyAccessRequestSchema),
    defaultValues: { reason: '' },
  });

  async function submit(request: EmergencyAccessRequest) {
    if (cooldown.secondsLeft > 0) return;
    const result = await action.run({ reason: request.reason.trim() });
    if (result.ok) {
      onDone(
        t('emergency.toast', {
          ns: 'accounts',
          name: account.displayName,
          until: formatDateTime(result.value.expiresAt, i18n.language, timeZone),
        }),
      );
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) onClose();
      }}
      title={t('emergency.title', { ns: 'accounts', name: account.displayName })}
      description={t('emergency.description', {
        ns: 'accounts',
        minutes: EMERGENCY_ACCESS_DURATION_MINUTES,
      })}
      closeLabel={t('dialog.close', { ns: 'common' })}
    >
      <form
        noValidate
        onSubmit={(event) => {
          void handleSubmit(submit)(event);
        }}
        className="flex flex-col gap-4"
      >
        {action.error !== undefined ? (
          <ErrorAlert error={action.error} secondsLeft={cooldown.secondsLeft} />
        ) : null}
        <Alert tone="warning">{t('emergency.warning', { ns: 'accounts' })}</Alert>
        <FormField
          label={t('emergency.reason.label', { ns: 'accounts' })}
          required
          help={t('emergency.reason.help', { ns: 'accounts' })}
          error={validationMessage(errors.reason, { field: 'reason' })}
        >
          {(field) => (
            <Input
              {...field}
              {...register('reason')}
              maxLength={EMERGENCY_ACCESS_REASON_MAX_LENGTH}
              autoComplete="off"
              invalid={field['aria-invalid'] === true}
            />
          )}
        </FormField>
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel', { ns: 'common' })}
          </Button>
          <Button type="submit" loading={action.pending} disabled={cooldown.secondsLeft > 0}>
            {t('emergency.submit', { ns: 'accounts' })}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
