import { AccessRequestsPage } from '../features/access-requests';
import { useMe } from '../shared/auth';

/** Container de ruta de `/access-requests`. Cualquier persona autenticada puede pedir acceso. */
export function AccessRequestsRoute() {
  const me = useMe();
  if (me === undefined) return null;
  return <AccessRequestsPage />;
}
