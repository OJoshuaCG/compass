import { Button, CopyButton, Dialog } from '@iam/ui';
import { useTranslation } from 'react-i18next';

import { useMe } from '../../../shared/auth';
import { formatClockTime } from '../model/security-recipients-model';

/** El código es de un solo uso y vale 15 minutos: se limpia el portapapeles a los 30 s como los demás secretos. */
const CLIPBOARD_CLEAR_MS = 30_000;

export type SecurityLinkCodeDialogProps = {
  /** Solo vive en el estado local de quien abre el diálogo; al cerrar se descarta. */
  code: string;
  expiresAt: string;
  onClose: () => void;
};

/**
 * Muestra el código de vinculación UNA vez, con el comando que hay que enviarle al bot. El valor se
 * pinta con la clase de «secreto revelado» (fondo opaco, monoespaciada, acento) y no se guarda en
 * Query ni en almacenamiento (docs/frontend.md §17, regla 7).
 */
export function SecurityLinkCodeDialog({ code, expiresAt, onClose }: SecurityLinkCodeDialogProps) {
  const { t, i18n } = useTranslation(['integrations', 'common']);
  const timeZone = useMe()?.user.timezone;
  const command = `/start ${code}`;
  const until = formatClockTime(expiresAt, i18n.language, timeZone);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('mine.link.title', { ns: 'integrations' })}
      description={t('mine.link.instructions', { ns: 'integrations' })}
      closeLabel={t('dialog.close', { ns: 'common' })}
    >
      <div className="flex flex-col gap-4">
        <p
          aria-label={t('mine.link.commandLabel', { ns: 'integrations' })}
          className="break-all rounded-md bg-raised p-3 font-mono text-base text-accent"
        >
          {command}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <CopyButton
            value={command}
            label={t('mine.link.copy', { ns: 'integrations' })}
            copiedLabel={t('clipboard.copied', { ns: 'common' })}
            failedLabel={t('clipboard.failed', { ns: 'common' })}
            clearAfterMs={CLIPBOARD_CLEAR_MS}
          />
        </div>
        <p className="text-sm text-text-secondary">
          {t('mine.link.validUntil', { ns: 'integrations', time: until })}
        </p>
        <p className="text-sm text-text-secondary">
          {t('mine.link.delay', { ns: 'integrations' })}
        </p>
        <div className="flex flex-wrap justify-end gap-3">
          <Button onClick={onClose}>{t('actions.close', { ns: 'common' })}</Button>
        </div>
      </div>
    </Dialog>
  );
}
