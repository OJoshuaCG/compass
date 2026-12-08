import { accessRequestSchema, type AccessRequest, type CreateAccessRequest } from '@iam/contracts';
import { z } from 'zod';

import { apiClient, type ApiClient } from '../../../shared/api';

/** Fábrica de claves de las solicitudes de acceso (docs/frontend.md §7.3). */
export const accessRequestsKeys = {
  all: ['access-requests'] as const,
  mine: () => [...accessRequestsKeys.all, 'mine'] as const,
  pending: () => [...accessRequestsKeys.all, 'pending'] as const,
};

const listResponseSchema = z.object({ data: z.array(accessRequestSchema) });

export type AccessRequestDecision = 'approve' | 'deny' | 'cancel';

/** `GET /access-requests/mine`: las solicitudes de quien consulta. */
export async function fetchMyAccessRequests(signal?: AbortSignal, client: ApiClient = apiClient) {
  const response = await client.get('/access-requests/mine', listResponseSchema, {
    ...(signal === undefined ? {} : { signal }),
  });
  return response.data;
}

/** `GET /access-requests/pending`: responde 403 sin el permiso `access_request.approve`. */
export async function fetchPendingAccessRequests(
  signal?: AbortSignal,
  client: ApiClient = apiClient,
) {
  const response = await client.get('/access-requests/pending', listResponseSchema, {
    ...(signal === undefined ? {} : { signal }),
  });
  return response.data;
}

/** `POST /access-requests` (201). El cliente HTTP añade la clave de idempotencia. */
export function createAccessRequest(body: CreateAccessRequest, client: ApiClient = apiClient) {
  return client.post('/access-requests', accessRequestSchema, { body });
}

/** `POST /access-requests/:id/approve|deny|cancel` (200): devuelve la solicitud ya decidida. */
export function decideAccessRequest(
  request: Pick<AccessRequest, 'id'>,
  decision: AccessRequestDecision,
  client: ApiClient = apiClient,
) {
  return client.post(`/access-requests/${request.id}/${decision}`, accessRequestSchema);
}
