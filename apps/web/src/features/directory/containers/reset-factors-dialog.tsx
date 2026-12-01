import {
  FACTORS_RESET_REASON_MAX_LENGTH,
  resetFactorsRequestSchema,
  type ManagedUser,
  type ResetFactorsRequest,
} from '@iam/contracts';
import { Alert, Button, Dialog, FormField, Input } from '@iam/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { useAsyncAction, useRateLimitCooldown } from '../../../shared/api';
import { ErrorAlert, useValidationMessage } from '../../../shared/i18n';
import { teamApi } from '../api/team-api';

export type ResetFactorsDialogProps = {
  person: ManagedUser;
  onClose: () => void;
  /** Éxito: recibe el aviso ya traducido; el padre cierra y recarga. */
  onDone: (message: string) => void;
};

/**
 * Restablecer los factores de una persona que perdió todo (AU-13). Pide un motivo escrito; la
 * reautenticación la gestiona el cliente HTTP (abre su diálogo y reintenta una vez). El servidor decide
 * siempre: aquí solo se evita enviar un motivo vacío o demasiado corto.
 */
export function ResetFactorsDialog({ person, onClose, onDone }: ResetFactorsDialogProps) {
  const { t } = useTranslation(['directory', 'common']);
  const validationMessage = useValidationMessage();
  const action = useAsyncAction((request: ResetFactorsRequest) =>
    teamApi.resetFactors(person.id, request.reason),
  );
  const cooldown = useRateLimitCooldown(action.error);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ResetFactorsRequest>({
    resolver: zodResolver(resetFactorsRequestSchema),
    defaultValues: { reason: '' },
  });

  async function submit(request: ResetFactorsRequest) {
    if (cooldown.secondsLeft > 0) return;
    const result = await action.run({ reason: request.reason.trim() });
    if (result.ok) {
      onDone(t('resetFactors.toast', { ns: 'directory', name: person.displayName }));
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) onClose();
      }}
      title={t('resetFactors.title', { ns: 'directory', name: person.displayName })}
      description={t('resetFactors.description', { ns: 'directory' })}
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
        <Alert tone="warning">{t('resetFactors.warning', { ns: 'directory' })}</Alert>
        <FormField
          label={t('resetFactors.reason.label', { ns: 'directory' })}
          required
          help={t('resetFactors.reason.help', { ns: 'directory' })}
          error={validationMessage(errors.reason, { field: 'reason' })}
        >
          {(field) => (
            <Input
              {...field}
              {...register('reason')}
              maxLength={FACTORS_RESET_REASON_MAX_LENGTH}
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
            {t('resetFactors.submit', { ns: 'directory' })}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
