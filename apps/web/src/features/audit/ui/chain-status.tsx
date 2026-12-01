import { IconBubble, ScrollText, Skeleton } from '@iam/ui';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useMe } from '../../../shared/auth';
import { formatDateTime } from '../../../shared/lib';
import { auditKeys, fetchAuditChain } from '../api/audit-api';
import { shortHash } from '../model/audit-event-kind';

const DIGITS_ONLY = /^\d+$/;

/** El total llega como texto (la secuencia es `bigint`): se formatea sin pasar por `number`. */
function formatEventCount(totalEvents: string, locale: string): string {
  return DIGITS_ONLY.test(totalEvents)
    ? new Intl.NumberFormat(locale).format(BigInt(totalEvents))
    : totalEvents;
}

/**
 * Estado de la cadena de la organización: el único bloque oscuro de la pantalla, como en el
 * diseño. Solo se monta para quien tiene `audit.read_all` (el servidor responde 403 al resto). Si
 * la consulta falla el bloque desaparece: la tabla de eventos no depende de él.
 */
export function ChainStatus() {
  const { t, i18n } = useTranslation('common');
  const me = useMe();
  const chain = useQuery({
    queryKey: auditKeys.chain(),
    queryFn: ({ signal }) => fetchAuditChain(signal),
    // El bloque es accesorio: ante un fallo se oculta en seguida en lugar de reintentar con espera.
    retry: false,
  });

  if (chain.isError) return null;

  const total =
    chain.data === undefined ? null : formatEventCount(chain.data.totalEvents, i18n.language);
  const lastEventAt = chain.data?.lastEventAt ?? null;

  return (
    <section
      aria-labelledby="audit-chain-title"
      aria-busy={chain.isPending}
      className="flex flex-wrap items-center gap-4 rounded-lg border border-border-strong bg-sidebar p-5 text-text"
    >
      <IconBubble tone="accent" icon={<ScrollText className="size-5" />} className="size-11" />
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
        <h2 id="audit-chain-title" className="text-base font-bold">
          {t('audit.chain.title')}
        </h2>
        <p className="text-sm text-text-secondary">{t('audit.chain.note')}</p>
        {lastEventAt !== null ? (
          <p className="text-sm text-text-secondary">
            {t('audit.chain.lastEvent', {
              when: formatDateTime(lastEventAt, i18n.language, me?.user.timezone),
            })}
          </p>
        ) : null}
      </div>
      {chain.data === undefined || total === null ? (
        <Skeleton className="h-10 w-40" />
      ) : (
        <dl className="flex flex-wrap gap-6 text-sm">
          <div className="flex flex-col">
            <dt className="text-text-secondary">{t('audit.chain.events')}</dt>
            <dd className="text-lg font-bold tabular-nums">{total}</dd>
          </div>
          <div className="flex flex-col">
            <dt className="text-text-secondary">{t('audit.chain.lastHash')}</dt>
            <dd className="font-mono text-lg">
              {chain.data.lastHash === null ? (
                t('audit.field.none')
              ) : (
                <>
                  <span aria-hidden="true">{shortHash(chain.data.lastHash)}</span>
                  <span className="sr-only">{chain.data.lastHash}</span>
                </>
              )}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}
