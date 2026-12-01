import type { AuditEventView } from '@iam/contracts';
import { Dialog } from '@iam/ui';
import { useTranslation } from 'react-i18next';

import { eventCategory } from '../model/audit-event-kind';

import { ResultLabel } from './result-label';
import { useEventText } from './use-event-text';

export type EventDetailDialogProps = {
  event: AuditEventView;
  /** Fecha y hora ya formateadas en el idioma y la zona de la persona. */
  when: string;
  onClose: () => void;
};

type DetailField = { label: string; value: string | null; mono?: boolean };

/** Clave de los metadatos donde la persona declara el motivo; se muestra aparte, como cita. */
const REASON_METADATA_KEY = 'reason';

/**
 * Detalle de un evento en un panel lateral, como en el diseño de Compass: resultado, motivo
 * declarado, datos del evento, metadatos y su encadenamiento con el anterior.
 */
export function EventDetailDialog({ event, when, onClose }: EventDetailDialogProps) {
  const { t } = useTranslation('common');
  const text = useEventText()(event);
  const category = eventCategory(event);
  const declaredReason =
    typeof event.metadata[REASON_METADATA_KEY] === 'string'
      ? event.metadata[REASON_METADATA_KEY]
      : null;
  const metadataEntries = Object.entries(event.metadata).filter(
    ([key]) => key !== REASON_METADATA_KEY,
  );
  const fields: DetailField[] = [
    { label: t('audit.field.actor'), value: event.actor?.displayName ?? null },
    { label: t('audit.field.type'), value: t(`audit.kind.${category ?? 'other'}`) },
    { label: t('audit.field.object'), value: text.subject },
    { label: t('audit.field.reasonCode'), value: event.reasonCode, mono: true },
    { label: t('audit.field.ip'), value: event.ip, mono: true },
    { label: t('audit.field.requestId'), value: event.requestId, mono: true },
    { label: t('audit.field.seq'), value: event.seq, mono: true },
  ];
  return (
    <Dialog
      open
      placement="side"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={text.action}
      description={when}
      closeLabel={t('dialog.close')}
    >
      <div className="flex flex-col gap-6 text-sm">
        <div className="flex flex-col gap-1">
          <ResultLabel outcome={event.outcome} />
          <p className="text-text-secondary">{t(`audit.resultLong.${event.outcome}`)}</p>
        </div>

        {declaredReason !== null ? (
          <div className="flex flex-col gap-1 rounded-md bg-raised p-3">
            <span className="text-xs font-semibold uppercase text-text-muted">
              {t('audit.field.reason')}
            </span>
            <q className="break-words text-text">{declaredReason}</q>
          </div>
        ) : null}

        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {fields.map(({ label, value, mono }) => (
            <div key={label} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-xs text-text-muted">{label}</dt>
              {value === null ? (
                <dd className="text-text-muted">{t('audit.field.none')}</dd>
              ) : (
                <dd
                  className={
                    mono === true
                      ? 'break-all font-mono text-xs text-text'
                      : 'break-words text-text'
                  }
                >
                  {value}
                </dd>
              )}
            </div>
          ))}
        </dl>

        {metadataEntries.length > 0 ? (
          <section aria-labelledby={`metadata-${event.id}`} className="flex flex-col gap-2">
            <h3
              id={`metadata-${event.id}`}
              className="text-xs font-semibold uppercase text-text-muted"
            >
              {t('audit.field.metadata')}
            </h3>
            <dl className="flex flex-col gap-1 rounded-md bg-raised p-3 font-mono text-xs break-all">
              {metadataEntries.map(([key, value]) => (
                <div key={key} className="flex gap-2">
                  <dt className="shrink-0 text-text-muted">{key}</dt>
                  <dd className="text-text">
                    {value === null ? t('audit.field.none') : String(value)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        <section aria-labelledby={`chain-${event.id}`} className="flex flex-col gap-2">
          <h3 id={`chain-${event.id}`} className="text-xs font-semibold uppercase text-text-muted">
            {t('audit.field.chain')}
          </h3>
          <dl className="flex flex-col gap-1 rounded-md bg-raised p-3 font-mono text-xs break-all">
            <div className="flex gap-2">
              <dt className="shrink-0 text-text-muted">{t('audit.field.previous')}</dt>
              <dd className="text-text">
                {event.prevHash === '' ? t('audit.field.genesis') : event.prevHash}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="shrink-0 text-text-muted">{t('audit.field.current')}</dt>
              <dd className="font-semibold text-text">{event.hash}</dd>
            </div>
          </dl>
          <p className="text-xs text-text-secondary">{t('audit.field.chainHelp')}</p>
        </section>
      </div>
    </Dialog>
  );
}
