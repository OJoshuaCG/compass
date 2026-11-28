import { CheckCircle2, Spinner, XCircle } from '@iam/ui';

import type { SmtpVerification } from '../containers/use-smtp-verification';

export type SmtpVerificationStatusProps = {
  verification: SmtpVerification;
  labels: {
    checking: string;
    valid: string;
    /** Mensaje ya traducido del código de fallo. */
    failed: string;
  };
};

/**
 * Estado de la comprobación junto a la contraseña. Nunca va solo en color: ícono más texto. Es un
 * `role="status"` (no asertivo) para no interrumpir a quien escribe.
 */
export function SmtpVerificationStatus({ verification, labels }: SmtpVerificationStatusProps) {
  return (
    <div role="status" className="min-h-5 text-sm empty:hidden">
      {verification.state === 'checking' ? (
        <span className="inline-flex items-center gap-1.5 text-text-secondary">
          <Spinner />
          {labels.checking}
        </span>
      ) : null}
      {verification.state === 'valid' ? (
        <span className="inline-flex items-center gap-1.5 font-medium text-success">
          <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
          {labels.valid}
        </span>
      ) : null}
      {verification.state === 'failed' ? (
        <span className="inline-flex items-start gap-1.5 text-danger">
          <XCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {labels.failed}
        </span>
      ) : null}
    </div>
  );
}
