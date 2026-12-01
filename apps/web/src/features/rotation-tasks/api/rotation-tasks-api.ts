import {
  pageSchema,
  rotationTaskSchema,
  type RotationTask,
  type RotationTaskView,
} from '@iam/contracts';

import { apiClient, type ApiClient, type FetchPage } from '../../../shared/api';

/** Fábrica de claves de las tareas de rotación (docs/frontend.md §7.3). `useTableQuery` añade la vista. */
export const rotationTaskKeys = {
  all: ['rotation-tasks'] as const,
  list: (view: RotationTaskView) => [...rotationTaskKeys.all, 'list', view] as const,
};

const tasksPageSchema = pageSchema(rotationTaskSchema);

/**
 * `GET /rotation-tasks?view=&cursor=&limit=`: orden fijo del servidor (la más urgente primero, o la
 * cerrada más reciente primero en las completadas). La vista no es parte de `PageParams`, así que cada
 * una tiene su propio `fetchPage`. Quién ve qué (toda la organización o solo lo propio) lo decide el servidor.
 */
export function createRotationTasksFetcher(
  view: RotationTaskView,
  client: ApiClient = apiClient,
): FetchPage<RotationTask> {
  return (params, signal) =>
    client.get('/rotation-tasks', tasksPageSchema, {
      signal,
      query: { view, cursor: params.cursor, limit: params.limit },
    });
}
