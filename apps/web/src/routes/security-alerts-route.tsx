import { SecurityAlertsPage } from '../features/integrations';
import { useMe } from '../shared/auth';

import { NotFoundPage } from './not-found-page';

/**
 * Container de ruta de `/security-alerts`. Sin `alerts.security.manage` responde como una ruta inexistente
 * (no revela la pantalla); es solo comodidad, porque el backend decide siempre.
 */
export function SecurityAlertsRoute() {
  const me = useMe();
  if (me === undefined) return null;
  return me.permissions.includes('alerts.security.manage') ? (
    <SecurityAlertsPage />
  ) : (
    <NotFoundPage />
  );
}
