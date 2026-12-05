import type { AuditEventView } from '@iam/contracts';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

export type EventText = {
  /** Qué ocurrió ("Reveló una contraseña"); una acción sin frase se muestra tal cual. */
  action: string;
  /** Sobre qué: el nombre del objeto o, si no se resolvió, su tipo. `null` si no hay objeto. */
  subject: string | null;
};

/** Acción cuyo detalle útil para quien lee es el permiso que se negó, no el objeto. */
const DENIED_ACTION = 'authz.denied';

/**
 * Frases de un evento en el idioma activo. La frase la arma el cliente: el servidor solo manda la
 * acción (`dominio.verbo`). Una acción o un tipo de objeto sin traducción se muestran tal cual, de
 * modo que un evento nuevo del servidor nunca deja una clave rota ni una celda vacía.
 */
export function useEventText(): (event: AuditEventView) => EventText {
  const { t, i18n } = useTranslation('common');
  return useCallback(
    (event) => {
      const translateOrRaw = (prefix: string, raw: string) => {
        const key = `${prefix}.${raw}`;
        return i18n.exists(key, { ns: 'common' }) ? t(key) : raw;
      };
      const deniedPermission =
        event.action === DENIED_ACTION && typeof event.metadata.permission === 'string'
          ? event.metadata.permission
          : null;
      const typeLabel =
        event.targetType === null ? null : translateOrRaw('audit.target', event.targetType);
      return {
        action: translateOrRaw('audit.action', event.action),
        subject: deniedPermission ?? event.targetName ?? typeLabel,
      };
    },
    [t, i18n],
  );
}
