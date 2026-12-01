import {
  auditChainSummarySchema,
  auditEventSchema,
  pageSchema,
  type AuditCategory,
  type AuditEventView,
  type AuditRange,
} from '@iam/contracts';

import { apiClient, type ApiClient, type FetchPage } from '../../../shared/api';

/** Fábrica de claves de la auditoría (docs/frontend.md §7.3). `useTableQuery` añade la vista. */
export const auditKeys = {
  all: ['audit'] as const,
  events: (type: AuditCategory | undefined, range: AuditRange) =>
    [...auditKeys.all, 'events', type ?? 'all', range] as const,
  chain: () => [...auditKeys.all, 'chain'] as const,
};

const eventsPageSchema = pageSchema(auditEventSchema);

/**
 * `GET /audit/events?cursor=&limit=&type=&range=&q=`, del más reciente al más antiguo. El tipo y
 * el periodo no son parte de `PageParams`: cada combinación tiene su propio `fetchPage`.
 */
export function createAuditEventsFetcher(
  type: AuditCategory | undefined,
  range: AuditRange,
  client: ApiClient = apiClient,
): FetchPage<AuditEventView> {
  return (params, signal) =>
    client.get('/audit/events', eventsPageSchema, {
      signal,
      query: {
        cursor: params.cursor,
        limit: params.limit,
        type,
        range,
        q: params.q,
      },
    });
}

/** `GET /audit/chain`: último eslabón de la cadena. El servidor responde 403 sin `audit.read_all`. */
export function fetchAuditChain(signal: AbortSignal, client: ApiClient = apiClient) {
  return client.get('/audit/chain', auditChainSummarySchema, { signal });
}
