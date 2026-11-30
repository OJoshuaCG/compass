import { ErrorCode } from '@iam/contracts';
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';

import { ApiError } from '../shared/api';
import { sessionKeys } from '../shared/auth/session';

function isPermissionDenied(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status === 403 && error.code === ErrorCode.AUTHZ_PERMISSION
  );
}

/**
 * Valores por defecto de Query: `staleTime` explícito y sin reintentos para errores 4xx
 * (reintentar un 403 o 404 no cambia el resultado). Los secretos revelados NO pasan por esta
 * caché (docs/frontend.md §9).
 *
 * Si el servidor niega por permiso (403 `AUTHZ.PERMISSION`), lo más probable es que los permisos de
 * la persona cambiaran mientras tenía la pantalla abierta: el servidor los recalcula en cada
 * petición, pero `/me` está en caché y la interfaz seguiría ofreciendo acciones que ya no puede
 * usar. Se vuelve a pedir `/me` en vez de cerrarle la sesión (decisión de la persona dueña,
 * 2026-11-30): la seguridad la sigue dando el servidor, la pantalla solo se pone al día.
 */
export function createQueryClient(): QueryClient {
  const refreshSessionOnPermissionDenied = (error: unknown): void => {
    if (isPermissionDenied(error)) {
      void queryClient.invalidateQueries({ queryKey: sessionKeys.me() });
    }
  };
  const queryClient: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: refreshSessionOnPermissionDenied }),
    mutationCache: new MutationCache({ onError: refreshSessionOnPermissionDenied }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: (failureCount, error) => {
          const clientError =
            error instanceof ApiError && error.status >= 400 && error.status < 500;
          return !clientError && failureCount < 2;
        },
      },
    },
  });
  return queryClient;
}
