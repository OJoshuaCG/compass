import type { TelegramIntegration } from '@iam/contracts';
import { Alert, Button, Card, CardBody, Spinner, StatusBadge } from '@iam/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ErrorAlert } from '../../../shared/i18n';
import { useToast } from '../../../shared/toast';
import { fetchTelegramIntegrations, integrationsKeys } from '../api/integrations-api';
import { TELEGRAM_SECURITY_KIND, findActiveChannel } from '../model/telegram-channel-model';
import { ArchiveTelegramChannelDialog } from './archive-telegram-channel-dialog';
import { TelegramChannelDialog } from './telegram-channel-dialog';
import { TelegramTokenDialog } from './telegram-token-dialog';

type OpenDialog = 'channel' | 'token' | 'archive' | null;

type BotDetailsProps = {
  channel: TelegramIntegration;
  onEdit: () => void;
  onChangeToken: () => void;
  onArchive: () => void;
};

/** Datos del bot vigente. El token nunca se muestra y el canal no tiene chat ni envío de prueba. */
function BotDetails({ channel, onEdit, onChangeToken, onArchive }: BotDetailsProps) {
  const { t } = useTranslation('integrations');
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid gap-3 text-sm sm:grid-cols-[max-content_1fr] sm:gap-x-6">
        <dt className="text-text-secondary">{t('telegram.details.name')}</dt>
        <dd className="break-words text-text">{channel.name}</dd>
        <dt className="text-text-secondary">{t('telegram.details.botToken')}</dt>
        <dd>
          <StatusBadge
            status={channel.hasBotToken ? 'success' : 'warning'}
            label={
              channel.hasBotToken
                ? t('telegram.details.tokenSaved')
                : t('telegram.details.tokenMissing')
            }
          />
        </dd>
      </dl>
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" onClick={onEdit}>
          {t('securityBot.actions.edit')}
        </Button>
        <Button variant="secondary" onClick={onChangeToken}>
          {t('telegram.actions.changeToken')}
        </Button>
        <Button variant="secondary" onClick={onArchive}>
          {t('telegram.actions.archive')}
        </Button>
      </div>
    </div>
  );
}

/**
 * Bot de seguridad: el bot de Telegram (token de BotFather) por el que llegan los avisos a cada persona
 * vinculada. Reutiliza los diálogos del canal de infraestructura, sin chat. El servidor decide el permiso
 * y pide reautenticación en cada escritura.
 */
export function SecurityBotSection() {
  const { t } = useTranslation(['integrations', 'common']);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [dialog, setDialog] = useState<OpenDialog>(null);

  const query = useQuery({
    queryKey: integrationsKeys.telegram(),
    queryFn: ({ signal }) => fetchTelegramIntegrations(signal),
    staleTime: 0,
  });

  function finish(messageKey: string) {
    setDialog(null);
    toast.show(t(messageKey, { ns: 'integrations' }), 'success');
    // Alta o archivado del bot cambian lo que la lista de destinatarios puede hacer.
    void queryClient.invalidateQueries({ queryKey: integrationsKeys.telegram() });
  }

  const channel =
    query.data === undefined
      ? undefined
      : findActiveChannel(query.data.data, TELEGRAM_SECURITY_KIND);

  return (
    <section aria-labelledby="security-bot-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="security-bot-title" className="text-base font-medium text-text">
          {t('securityBot.title', { ns: 'integrations' })}
        </h2>
        <p className="text-sm text-text-secondary">
          {t('securityBot.description', { ns: 'integrations' })}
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
          {query.isSuccess && channel === undefined ? (
            <div className="flex flex-col gap-4">
              <Alert tone="info">{t('securityBot.empty', { ns: 'integrations' })}</Alert>
              <div>
                <Button
                  onClick={() => {
                    setDialog('channel');
                  }}
                >
                  {t('securityBot.actions.configure', { ns: 'integrations' })}
                </Button>
              </div>
            </div>
          ) : null}
          {query.isSuccess && channel !== undefined ? (
            <BotDetails
              channel={channel}
              onEdit={() => {
                setDialog('channel');
              }}
              onChangeToken={() => {
                setDialog('token');
              }}
              onArchive={() => {
                setDialog('archive');
              }}
            />
          ) : null}
        </CardBody>
      </Card>
      {dialog === 'channel' ? (
        <TelegramChannelDialog
          kind={TELEGRAM_SECURITY_KIND}
          channel={channel}
          onClose={() => {
            setDialog(null);
          }}
          onSaved={() => {
            finish(channel === undefined ? 'securityBot.created' : 'securityBot.updated');
          }}
        />
      ) : null}
      {dialog === 'token' && channel !== undefined ? (
        <TelegramTokenDialog
          channel={channel}
          onClose={() => {
            setDialog(null);
          }}
          onSaved={() => {
            finish('telegram.tokenSaved');
          }}
        />
      ) : null}
      {dialog === 'archive' && channel !== undefined ? (
        <ArchiveTelegramChannelDialog
          kind={TELEGRAM_SECURITY_KIND}
          channel={channel}
          onClose={() => {
            setDialog(null);
          }}
          onDone={() => {
            finish('securityBot.archived');
          }}
        />
      ) : null}
    </section>
  );
}
