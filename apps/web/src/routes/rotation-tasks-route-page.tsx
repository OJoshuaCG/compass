import { getRouteApi } from '@tanstack/react-router';

import { RotationTasksPage } from '../features/rotation-tasks';
import { useMe } from '../shared/auth';

import { NotFoundPage } from './not-found-page';
import { rotationTasksSearchSchema } from './rotation-tasks-search';

// `getRouteApi` evita importar la definición de la ruta (que carga este archivo de forma
// diferida) y así no hay dependencia circular.
const route = getRouteApi('/_app/rotation-tasks');

/**
 * Container de `/rotation-tasks`: solo con `rotation.manage`; sin él responde como una ruta
 * inexistente. Es comodidad: qué tareas se ven (todas o solo las propias) lo decide el servidor.
 */
export function RotationTasksRoutePage() {
  const me = useMe();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  if (me === undefined) return null;
  if (!me.permissions.includes('rotation.manage')) return <NotFoundPage />;
  return (
    <RotationTasksPage
      search={search}
      onSearchChange={(patch) => {
        void navigate({
          search: (previous) => rotationTasksSearchSchema.parse({ ...previous, ...patch }),
        });
      }}
    />
  );
}
