import {
  verifySmtpConnectionRequestSchema,
  type VerifySmtpConnectionRequest,
} from '@iam/contracts';
import { useEffect, useState } from 'react';

import { isReauthCancelled } from '../../../shared/api';
import { verifySmtpConnection } from '../api/integrations-api';
import { SMTP_VERIFY_DELAY_MS } from '../model/smtp-settings-model';

export type SmtpVerification =
  | { readonly state: 'idle' }
  | { readonly state: 'checking' }
  | { readonly state: 'valid' }
  /** `outcome` es el código estable del servidor, o `UNAVAILABLE` si la comprobación no pudo hacerse. */
  | { readonly state: 'failed'; readonly outcome: string };

const IDLE: SmtpVerification = { state: 'idle' };
const CHECKING: SmtpVerification = { state: 'checking' };
const UNAVAILABLE = 'UNAVAILABLE';

type Settled = { readonly key: string; readonly value: SmtpVerification };

/**
 * Comprueba la conexión SMTP con lo tecleado, sin botón: espera a que la persona deje de escribir y solo
 * vuelve a comprobar si cambió algo. La contraseña vive aquí, en memoria del componente (nunca en Query
 * ni en el almacenamiento) y cada cambio cancela la petición anterior.
 *
 * Cancelar la confirmación de identidad no es una falla: se queda sin resultado y sin aviso.
 */
export function useSmtpVerification(request: VerifySmtpConnectionRequest | null): SmtpVerification {
  const key = request === null ? null : JSON.stringify(request);
  const [settled, setSettled] = useState<Settled | null>(null);

  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const body = verifySmtpConnectionRequestSchema.parse(JSON.parse(key));
      verifySmtpConnection(body, controller.signal).then(
        ({ outcome }) => {
          if (controller.signal.aborted) return;
          setSettled({
            key,
            value: outcome === 'verified' ? { state: 'valid' } : { state: 'failed', outcome },
          });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setSettled({
            key,
            value: isReauthCancelled(error) ? IDLE : { state: 'failed', outcome: UNAVAILABLE },
          });
        },
      );
    }, SMTP_VERIFY_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key]);

  if (key === null) return IDLE;
  return settled?.key === key ? settled.value : CHECKING;
}
