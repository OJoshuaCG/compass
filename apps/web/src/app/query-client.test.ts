import { describe, expect, it } from 'vitest';

import { ApiError } from '../shared/api';
import { sessionKeys } from '../shared/auth/session';

import { createQueryClient } from './query-client';

const FORBIDDEN_STATUS = 403;

function apiError(code: string): ApiError {
  return new ApiError({ status: FORBIDDEN_STATUS, code, title: 'Forbidden' });
}

function createClientWithCachedSession() {
  const queryClient = createQueryClient();
  queryClient.setQueryData(sessionKeys.me(), { kind: 'anonymous' });
  return queryClient;
}

function isSessionStale(queryClient: ReturnType<typeof createQueryClient>): boolean {
  return queryClient.getQueryState(sessionKeys.me())?.isInvalidated === true;
}

describe('createQueryClient: permissions changed while the screen was open', () => {
  it('marks /me stale when a query is denied for permission', async () => {
    const queryClient = createClientWithCachedSession();

    await queryClient
      .query({
        queryKey: ['denied-query'],
        queryFn: () => Promise.reject(apiError('AUTHZ.PERMISSION')),
      })
      .catch(() => undefined);

    expect(isSessionStale(queryClient)).toBe(true);
  });

  it('marks /me stale when a mutation is denied for permission', async () => {
    const queryClient = createClientWithCachedSession();

    await queryClient
      .getMutationCache()
      .build(queryClient, { mutationFn: () => Promise.reject(apiError('AUTHZ.PERMISSION')) })
      .execute(undefined)
      .catch(() => undefined);

    expect(isSessionStale(queryClient)).toBe(true);
  });

  it('leaves /me alone for other 403 errors (hierarchy, re-authentication)', async () => {
    const queryClient = createClientWithCachedSession();

    await queryClient
      .query({
        queryKey: ['other-denial'],
        queryFn: () => Promise.reject(apiError('AUTHZ.HIERARCHY.NOT_IN_SUBTREE')),
      })
      .catch(() => undefined);

    expect(isSessionStale(queryClient)).toBe(false);
  });
});
