import type { TelegramIntegration } from '@iam/contracts';
import { Button, Dialog, FormField, Input, PasswordInput } from '@iam/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { applyFieldErrors, useAsyncAction, useRateLimitCooldown } from '../../../shared/api';
import { ErrorAlert, useValidationMessage } from '../../../shared/i18n';
import { createTelegramIntegration, updateTelegramIntegration } from '../api/integrations-api';
import {
  TELEGRAM_INFRA_KIND,
  TELEGRAM_SECURITY_KIND,
  createSecurityChannelFormSchema,
  createTelegramChannelFormSchema,
  editSecurityChannelFormSchema,
  editTelegramChannelFormSchema,
  type CreateTelegramChannelFormValues,
  type TelegramChannelKind,
} from '../model/telegram-channel-model';

type ChannelFormProps = {
  /** El canal de seguridad no tiene chat: ni se pide ni se envía. */
  kind: TelegramChannelKind;
  /** Sin canal vigente se da de alta uno (con token); con canal se editan solo nombre y chat. */
  channel: TelegramIntegration | undefined;
  onCancel: () => void;
  onSaved: () => void;
};

/**
 * El token vive solo en el estado de este formulario: se envía con `useAsyncAction` (nunca con Query),
 * no se precarga (la API no lo devuelve) y se descarta al cerrar porque el formulario se desmonta con
 * el diálogo (docs/frontend.md §17, regla 7).
 */
function ChannelForm({ kind, channel, onCancel, onSaved }: ChannelFormProps) {
  const { t } = useTranslation(['integrations', 'common', 'errors']);
  const validationMessage = useValidationMessage();
  const isCreating = channel === undefined;
  const hasChat = kind === TELEGRAM_INFRA_KIND;
  const keyPrefix = hasChat ? 'telegram' : 'securityBot';
  const action = useAsyncAction(async (values: CreateTelegramChannelFormValues) => {
    if (channel === undefined) {
      if (!hasChat) {
        const parsed = createSecurityChannelFormSchema.parse(values);
        return createTelegramIntegration({
          kind: TELEGRAM_SECURITY_KIND,
          name: parsed.name,
          botToken: parsed.botToken,
        });
      }
      const parsed = createTelegramChannelFormSchema.parse(values);
      return createTelegramIntegration({ kind: TELEGRAM_INFRA_KIND, ...parsed });
    }
    if (!hasChat) {
      const parsed = editSecurityChannelFormSchema.parse(values);
      return updateTelegramIntegration(channel.id, { name: parsed.name });
    }
    const parsed = editTelegramChannelFormSchema.parse(values);
    return updateTelegramIntegration(channel.id, { name: parsed.name, chatId: parsed.chatId });
  });
  const cooldown = useRateLimitCooldown(action.error);

  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
  } = useForm<CreateTelegramChannelFormValues>({
    resolver: zodResolver(formSchemaFor(kind, isCreating)),
    defaultValues: { name: channel?.name ?? '', chatId: channel?.chatId ?? '', botToken: '' },
  });
  const name = useWatch({ control, name: 'name' });
  const chatId = useWatch({ control, name: 'chatId' });
  const botToken = useWatch({ control, name: 'botToken' });

  async function submit(values: CreateTelegramChannelFormValues) {
    const result = await action.run(values);
    if (result.ok) {
      onSaved();
      return;
    }
    // CHANNEL_ALREADY_ACTIVE, ARCHIVED, 403, 429 y 5xx se muestran en el aviso del diálogo.
    const knownFields = isCreating
      ? hasChat
        ? (['name', 'chatId', 'botToken'] as const)
        : (['name', 'botToken'] as const)
      : hasChat
        ? (['name', 'chatId'] as const)
        : (['name'] as const);
    if (
      applyFieldErrors(
        result.error,
        setError,
        knownFields,
        t('VALIDATION.FAILED', { ns: 'errors' }),
      )
    ) {
      action.reset();
    }
  }

  return (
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
      <FormField
        label={t('telegram.form.name', { ns: 'integrations' })}
        help={t(`${keyPrefix}.form.nameHelp`, { ns: 'integrations' })}
        required
        error={validationMessage(errors.name, { field: 'name', empty: name.trim() === '' })}
      >
        {(field) => (
          <Input
            {...field}
            {...register('name')}
            autoComplete="off"
            invalid={field['aria-invalid'] === true}
          />
        )}
      </FormField>
      {hasChat ? (
        <FormField
          label={t('telegram.form.chatId', { ns: 'integrations' })}
          help={t('telegram.form.chatIdHelp', { ns: 'integrations' })}
          required
          error={validationMessage(errors.chatId, { field: 'chatId', empty: chatId.trim() === '' })}
        >
          {(field) => (
            <Input
              {...field}
              {...register('chatId')}
              autoComplete="off"
              spellCheck={false}
              inputMode="numeric"
              className="font-mono"
              invalid={field['aria-invalid'] === true}
            />
          )}
        </FormField>
      ) : null}
      {isCreating ? (
        <FormField
          label={t('telegram.form.botToken', { ns: 'integrations' })}
          help={t('telegram.form.botTokenHelp', { ns: 'integrations' })}
          required
          error={validationMessage(errors.botToken, {
            field: 'botToken',
            empty: botToken.trim() === '',
          })}
        >
          {(field) => (
            <PasswordInput
              {...field}
              {...register('botToken')}
              // `new-password` evita que el gestor del navegador ofrezca la contraseña de la persona.
              autoComplete="new-password"
              spellCheck={false}
              showLabel={t('password.show', { ns: 'common' })}
              hideLabel={t('password.hide', { ns: 'common' })}
              invalid={field['aria-invalid'] === true}
            />
          )}
        </FormField>
      ) : null}
      <div className="flex flex-wrap justify-end gap-3">
        <Button variant="secondary" onClick={onCancel}>
          {t('actions.cancel', { ns: 'common' })}
        </Button>
        <Button type="submit" loading={action.pending} disabled={cooldown.secondsLeft > 0}>
          {isCreating
            ? t(`${keyPrefix}.create.submit`, { ns: 'integrations' })
            : t(`${keyPrefix}.edit.submit`, { ns: 'integrations' })}
        </Button>
      </div>
    </form>
  );
}

/** El resolvedor se elige por tipo y por modo (alta o edición); el de seguridad no valida chat. */
function formSchemaFor(kind: TelegramChannelKind, isCreating: boolean) {
  if (kind === TELEGRAM_SECURITY_KIND) {
    return isCreating ? createSecurityChannelFormSchema : editSecurityChannelFormSchema;
  }
  return isCreating ? createTelegramChannelFormSchema : editTelegramChannelFormSchema;
}

export type TelegramChannelDialogProps = {
  /** Tipo de canal; por omisión el de infraestructura. */
  kind?: TelegramChannelKind;
  channel: TelegramIntegration | undefined;
  onClose: () => void;
  /** Éxito: el padre cierra el diálogo, avisa y recarga el canal. */
  onSaved: () => void;
};

/** Diálogo para dar de alta o editar el canal de Telegram. Lo monta el padre solo mientras está abierto. */
export function TelegramChannelDialog({
  kind = TELEGRAM_INFRA_KIND,
  channel,
  onClose,
  onSaved,
}: TelegramChannelDialogProps) {
  const { t } = useTranslation(['integrations', 'common']);
  const isCreating = channel === undefined;
  const keyPrefix = kind === TELEGRAM_INFRA_KIND ? 'telegram' : 'securityBot';
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        isCreating
          ? t(`${keyPrefix}.create.title`, { ns: 'integrations' })
          : t(`${keyPrefix}.edit.title`, { ns: 'integrations' })
      }
      description={
        isCreating
          ? t(`${keyPrefix}.create.description`, { ns: 'integrations' })
          : t(`${keyPrefix}.edit.description`, { ns: 'integrations' })
      }
      closeLabel={t('dialog.close', { ns: 'common' })}
    >
      <ChannelForm kind={kind} channel={channel} onCancel={onClose} onSaved={onSaved} />
    </Dialog>
  );
}
