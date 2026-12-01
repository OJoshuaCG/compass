import type { AuditEventView } from '@iam/contracts';
import { AlertTriangle, Check, XCircle, cn, type LucideIcon } from '@iam/ui';
import { useTranslation } from 'react-i18next';

const RESULT_STYLE: Record<AuditEventView['outcome'], { icon: LucideIcon; className: string }> = {
  success: { icon: Check, className: 'text-success' },
  denied: { icon: XCircle, className: 'text-danger' },
  failure: { icon: AlertTriangle, className: 'text-warning' },
};

/** Resultado con ícono y texto: el color nunca es el único canal. */
export function ResultLabel({ outcome }: { outcome: AuditEventView['outcome'] }) {
  const { t } = useTranslation('common');
  const { icon: Icon, className } = RESULT_STYLE[outcome];
  return (
    <span className={cn('flex items-center gap-1.5 font-semibold', className)}>
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {t(`audit.result.${outcome}`)}
    </span>
  );
}
