import { SHARE_LEVELS, type ShareLevel } from '@iam/contracts';
import { ACCESS_REQUEST_REASON_MAX_LENGTH, ACCESS_REQUEST_REASON_MIN_LENGTH } from '@iam/contracts';
import { Button, FormField, Input, NativeSelect } from '@iam/ui';
import { useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { useAsyncAction, useRateLimitCooldown } from '../../../shared/api';
import { ErrorAlert } from '../../../shared/i18n';
import { createAccessRequest } from '../api/access-requests-api';
import {
  buildAccessRequest,
  DEFAULT_REQUEST_DURATION_MINUTES,
  DEFAULT_REQUEST_LEVEL,
  DURATION_OPTIONS_MINUTES,
  type RequestFormError,
} from '../model/request-form';

export type RequestAccessFormProps = {
  /** Éxito: el padre avisa y recarga «Mis solicitudes». */
  onCreated: () => void;
};

/**
 * Formulario «Pedir acceso». La cuenta se escribe o se pega como identificador o como enlace; el
 * nivel y la duración son listas fijas. El servidor valida todo de nuevo y su error se muestra
 * traducido sobre el formulario.
 */
export function RequestAccessForm({ onCreated }: RequestAccessFormProps) {
  const { t } = useTranslation(['accessRequests', 'common']);
  const [accountText, setAccountText] = useState('');
  const [level, setLevel] = useState<ShareLevel>(DEFAULT_REQUEST_LEVEL);
  const [durationMinutes, setDurationMinutes] = useState(DEFAULT_REQUEST_DURATION_MINUTES);
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<RequestFormError | undefined>(undefined);

  const action = useAsyncAction(createAccessRequest);
  const cooldown = useRateLimitCooldown(action.error);

  async function submit() {
    const built = buildAccessRequest({ accountText, level, durationMinutes, reason });
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    setFormError(undefined);
    const result = await action.run(built.request);
    if (!result.ok) return;
    setAccountText('');
    setLevel(DEFAULT_REQUEST_LEVEL);
    setDurationMinutes(DEFAULT_REQUEST_DURATION_MINUTES);
    setReason('');
    onCreated();
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="flex flex-col gap-4"
    >
      {action.error !== undefined ? (
        <ErrorAlert error={action.error} secondsLeft={cooldown.secondsLeft} />
      ) : null}
      <FormField
        label={t('request.account', { ns: 'accessRequests' })}
        help={t('request.accountHelp', { ns: 'accessRequests' })}
        error={
          formError === 'accountInvalid'
            ? t('request.accountInvalid', { ns: 'accessRequests' })
            : undefined
        }
        required
      >
        {(field) => (
          <Input
            {...field}
            value={accountText}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              setAccountText(event.target.value);
              setFormError(undefined);
            }}
            invalid={field['aria-invalid'] === true}
          />
        )}
      </FormField>
      <div className="grid gap-4 md:grid-cols-2">
        <FormField label={t('request.level', { ns: 'accessRequests' })} required>
          {(field) => (
            <NativeSelect
              {...field}
              value={level}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                setLevel(event.target.value as ShareLevel);
              }}
            >
              {SHARE_LEVELS.map((shareLevel) => (
                <option key={shareLevel} value={shareLevel}>
                  {t(`level.${shareLevel}`, { ns: 'accessRequests' })}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <FormField label={t('request.duration', { ns: 'accessRequests' })} required>
          {(field) => (
            <NativeSelect
              {...field}
              value={durationMinutes}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                setDurationMinutes(Number(event.target.value));
              }}
            >
              {DURATION_OPTIONS_MINUTES.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {t(`duration.${String(minutes)}`, { ns: 'accessRequests' })}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
      </div>
      <FormField
        label={t('request.reason', { ns: 'accessRequests' })}
        help={t('request.reasonHelp', {
          ns: 'accessRequests',
          min: ACCESS_REQUEST_REASON_MIN_LENGTH,
          max: ACCESS_REQUEST_REASON_MAX_LENGTH,
        })}
        error={
          formError === 'reasonInvalid'
            ? t('request.reasonInvalid', {
                ns: 'accessRequests',
                min: ACCESS_REQUEST_REASON_MIN_LENGTH,
                max: ACCESS_REQUEST_REASON_MAX_LENGTH,
              })
            : undefined
        }
        required
      >
        {(field) => (
          // `@iam/ui` aún no tiene área de texto (docs/frontend.md §5.2, pendiente del catálogo):
          // se usa la nativa con las mismas clases que `Input`, de 16 px en móvil.
          <textarea
            {...field}
            rows={3}
            value={reason}
            maxLength={ACCESS_REQUEST_REASON_MAX_LENGTH}
            onChange={(event: ChangeEvent<HTMLTextAreaElement>) => {
              setReason(event.target.value);
              setFormError(undefined);
            }}
            className={`w-full rounded-md border bg-raised px-3 py-2 text-base text-text transition-colors duration-fast hover:border-text-muted md:text-sm ${
              field['aria-invalid'] === true
                ? 'border-danger hover:border-danger'
                : 'border-border-input'
            }`}
          />
        )}
      </FormField>
      <div className="flex flex-wrap justify-end gap-3">
        <Button type="submit" loading={action.pending} disabled={cooldown.secondsLeft > 0}>
          {t('request.submit', { ns: 'accessRequests' })}
        </Button>
      </div>
    </form>
  );
}
