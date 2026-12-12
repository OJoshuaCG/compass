import type { SecurityAlertEventCodeValue, SecurityRecipient } from '@iam/contracts';
import { Alert, Button, Card, CardBody, Checkbox, Spinner, StatusBadge } from '@iam/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAsyncAction, useRateLimitCooldown } from '../../../shared/api';
import { useMe } from '../../../shared/auth';
import { ErrorAlert } from '../../../shared/i18n';
import { formatDateTime } from '../../../shared/lib';
import { useToast } from '../../../shared/toast';
import {
  integrationsKeys,
  removeSecurityRecipient,
  requestSecurityLinkCode,
  saveMySecurityEvents,
} from '../api/integrations-api';
import {
  SECURITY_EVENT_CODES,
  findSelfRecipient,
  formatClockTime,
  isActiveRecipient,
  toggleEventCode,
} from '../model/security-recipients-model';
import { SecurityLinkCodeDialog } from './security-link-code-dialog';
import { useSecurityRecipients } from './use-security-recipients';

type IssuedCode = { code: string; expiresAt: string };

type EventsFormProps = {
  recipient: SecurityRecipient;
};

/** Casillas de los eventos que quien consulta quiere recibir. Se exige al menos uno. */
function EventsForm({ recipient }: EventsFormProps) {
  const { t } = useTranslation(['integrations', 'common']);
  const queryClient = useQueryClient();
  const toast = useToast();
  const reasonId = useId();
  // `null` = sin tocar: se muestran los valores del servidor, sin copiarlos a un estado con un efecto.
  const [draft, setDraft] = useState<SecurityAlertEventCodeValue[] | null>(null);
  const selected = draft ?? recipient.eventCodes;
  const action = useAsyncAction(saveMySecurityEvents);
  const cooldown = useRateLimitCooldown(action.error);
  const hasNone = selected.length === 0;

  async function submit() {
    if (hasNone) return;
    const result = await action.run(selected);
    if (!result.ok) return;
    setDraft(null);
    toast.show(t('mine.events.saved', { ns: 'integrations' }), 'success');
    await queryClient.invalidateQueries({ queryKey: integrationsKeys.securityRecipients() });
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
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-base font-medium text-text">
          {t('mine.events.legend', { ns: 'integrations' })}
        </legend>
        {SECURITY_EVENT_CODES.map((code) => (
          <EventRow
            key={code}
            code={code}
            checked={selected.includes(code)}
            describedBy={hasNone ? reasonId : undefined}
            onToggle={(isChecked) => {
              setDraft(toggleEventCode(selected, code, isChecked));
            }}
          />
        ))}
      </fieldset>
      {hasNone ? (
        <p id={reasonId} role="alert" className="text-sm text-danger">
          {t('mine.events.atLeastOne', { ns: 'integrations' })}
        </p>
      ) : null}
      <div>
        <Button
          type="submit"
          loading={action.pending}
          disabled={hasNone || draft === null || cooldown.secondsLeft > 0}
          aria-describedby={hasNone ? reasonId : undefined}
        >
          {t('mine.events.save', { ns: 'integrations' })}
        </Button>
      </div>
    </form>
  );
}

type EventRowProps = {
  code: SecurityAlertEventCodeValue;
  checked: boolean;
  describedBy: string | undefined;
  onToggle: (isChecked: boolean) => void;
};

function EventRow({ code, checked, describedBy, onToggle }: EventRowProps) {
  const { t } = useTranslation('integrations');
  const id = useId();
  const helpId = `${id}-help`;
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id={id}
        checked={checked}
        aria-describedby={[helpId, describedBy].filter(Boolean).join(' ')}
        onChange={(event) => {
          onToggle(event.target.checked);
        }}
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium text-text">
          {t(`events.${code}.label`)}
        </label>
        <p id={helpId} className="text-sm text-text-secondary">
          {t(`events.${code}.help`)}
        </p>
      </div>
    </div>
  );
}

type MyStatusProps = { recipient: SecurityRecipient | undefined };

/** Estado de quien consulta; el texto lleva la información y el ícono del chip la refuerza. */
function MyStatus({ recipient }: MyStatusProps) {
  const { t, i18n } = useTranslation('integrations');
  const timeZone = useMe()?.user.timezone;
  // La hora se toma al montar (no en cada render): basta para distinguir un código vigente de uno vencido.
  const [now] = useState(() => Date.now());
  if (recipient === undefined || recipient.status === 'unlinked') {
    return <StatusBadge status="neutral" label={t('mine.status.none')} />;
  }
  if (recipient.status === 'pending') {
    const isExpired =
      recipient.linkExpiresAt === null || new Date(recipient.linkExpiresAt).getTime() <= now;
    // El servidor no cambia el estado al caducar el código: la pantalla lo dice para no dejar esperando en vano.
    if (isExpired) return <StatusBadge status="neutral" label={t('mine.status.expired')} />;
    return (
      <StatusBadge
        status="warning"
        label={t('mine.status.pending', {
          time: formatClockTime(recipient.linkExpiresAt ?? '', i18n.language, timeZone),
        })}
      />
    );
  }
  const since =
    recipient.linkedAt === null ? '' : formatDateTime(recipient.linkedAt, i18n.language, timeZone);
  return <StatusBadge status="success" label={t('mine.status.linked', { date: since })} />;
}

/**
 * «Mi Telegram»: vincula o da de baja el chat propio y elige qué eventos recibir. El código de vinculación
 * vive solo en el estado de esta sección mientras el diálogo está abierto (nunca en Query ni en almacenamiento).
 */
export function MyTelegramSection() {
  const { t } = useTranslation(['integrations', 'common']);
  const queryClient = useQueryClient();
  const toast = useToast();
  const query = useSecurityRecipients();
  const [issued, setIssued] = useState<IssuedCode | undefined>(undefined);
  const link = useAsyncAction(requestSecurityLinkCode);
  const linkCooldown = useRateLimitCooldown(link.error);
  const unlink = useAsyncAction(removeSecurityRecipient);
  const me = useMe();

  const self = query.data === undefined ? undefined : findSelfRecipient(query.data.data);
  const isActive = isActiveRecipient(self);

  function refresh() {
    return queryClient.invalidateQueries({ queryKey: integrationsKeys.securityRecipients() });
  }

  async function startLink() {
    const result = await link.run();
    if (!result.ok) return;
    setIssued(result.value);
    await refresh();
  }

  async function unlinkMyself() {
    if (me === undefined) return;
    const result = await unlink.run(me.user.id);
    if (!result.ok) return;
    toast.show(t('mine.unlinked', { ns: 'integrations' }), 'success');
    await refresh();
  }

  return (
    <section aria-labelledby="my-telegram-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="my-telegram-title" className="text-base font-medium text-text">
          {t('mine.title', { ns: 'integrations' })}
        </h2>
        <p className="text-sm text-text-secondary">
          {t('mine.description', { ns: 'integrations' })}
        </p>
      </div>
      <Card>
        <CardBody>
          {query.isPending ? <Spinner label={t('state.loading', { ns: 'common' })} /> : null}
          {query.isError ? (
            <ErrorAlert
              error={query.error}
              onRetry={() => {
                void query.refetch();
              }}
            />
          ) : null}
          {query.isSuccess ? (
            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-4">
                <div>
                  <MyStatus recipient={self} />
                </div>
                {link.error !== undefined ? (
                  <ErrorAlert error={link.error} secondsLeft={linkCooldown.secondsLeft} />
                ) : null}
                {unlink.error !== undefined ? <ErrorAlert error={unlink.error} /> : null}
                {self?.status === 'pending' ? (
                  <Alert tone="info">{t('mine.pendingHint', { ns: 'integrations' })}</Alert>
                ) : null}
                {self?.status === 'linked' ? (
                  <Alert tone="warning">{t('mine.relinkHint', { ns: 'integrations' })}</Alert>
                ) : null}
                <div className="flex flex-wrap gap-3">
                  <Button
                    loading={link.pending}
                    disabled={linkCooldown.secondsLeft > 0}
                    onClick={() => {
                      void startLink();
                    }}
                  >
                    {self?.status === 'linked'
                      ? t('mine.actions.relink', { ns: 'integrations' })
                      : t('mine.actions.link', { ns: 'integrations' })}
                  </Button>
                  {isActive ? (
                    <Button
                      variant="secondary"
                      loading={unlink.pending}
                      onClick={() => {
                        void unlinkMyself();
                      }}
                    >
                      {t('mine.actions.unlink', { ns: 'integrations' })}
                    </Button>
                  ) : null}
                </div>
              </div>
              {self !== undefined && isActive ? <EventsForm recipient={self} /> : null}
            </div>
          ) : null}
        </CardBody>
      </Card>
      {issued !== undefined ? (
        <SecurityLinkCodeDialog
          code={issued.code}
          expiresAt={issued.expiresAt}
          onClose={() => {
            setIssued(undefined);
          }}
        />
      ) : null}
    </section>
  );
}
