import { PageHeader, Spinner } from '@iam/ui';
import { useTranslation } from 'react-i18next';

import { useLazyCatalog } from '../../../shared/i18n/use-lazy-catalog';
import { MyTelegramSection } from './my-telegram-section';
import { SecurityBotSection } from './security-bot-section';
import { SecurityRecipientsSection } from './security-recipients-section';

/**
 * Container de `/security-alerts`: el bot de seguridad, el Telegram propio y los destinatarios de los avisos
 * de eventos críticos. El permiso `alerts.security.manage` lo comprueba la ruta como comodidad; el servidor decide.
 */
export function SecurityAlertsPage() {
  const catalogReady = useLazyCatalog('integrations');
  const { t } = useTranslation(['integrations', 'common']);
  if (!catalogReady) return <Spinner label={t('state.loading', { ns: 'common' })} />;
  return (
    <>
      <PageHeader
        eyebrow={t('nav.group.access', { ns: 'common' })}
        title={t('securityAlerts.title', { ns: 'integrations' })}
        description={t('securityAlerts.description', { ns: 'integrations' })}
      />
      <div className="mt-6 flex max-w-2xl flex-col gap-8">
        <SecurityBotSection />
        <MyTelegramSection />
        <SecurityRecipientsSection />
      </div>
    </>
  );
}
