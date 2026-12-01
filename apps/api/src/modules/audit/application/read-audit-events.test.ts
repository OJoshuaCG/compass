/**
 * SENSIBLE (ruta protegida: auditoría). Esta prueba la debe revisar una persona.
 *
 * Protege el alcance de lectura de la bitácora: quién ve toda la organización, quién solo su
 * subárbol, que la negación se audita por el motor y que ningún parámetro amplía el alcance.
 */
import type { Permission } from '@iam/contracts';
import { describe, expect, it, vi } from 'vitest';

import {
  DomainError,
  asOrganizationId,
  asUserId,
  encodeKeysetCursor,
} from '../../../shared/kernel/index.js';
import type { UnitOfWork } from '../../organization/index.js';
import type {
  AuditChainHead,
  AuditEventPage,
  AuditEventReader,
  AuditEventRow,
} from './ports/audit-event-reader.js';
import { ReadAuditEvents } from './read-audit-events.js';
import type { AuditReadAuthorizer } from './read-audit-events.js';

const READER_ID = asUserId('reader-1');
const NOW = new Date('2026-11-30T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

const sampleRow = (seq: bigint): AuditEventRow => ({
  id: `event-${String(seq)}`,
  organizationId: asOrganizationId('org-1'),
  seq,
  actorId: asUserId('actor-1'),
  action: 'credential.revealed',
  targetType: 'credential',
  targetId: 'target-1',
  outcome: 'success',
  reasonCode: null,
  ip: '203.0.113.7',
  requestId: '',
  metadata: { limit: 30 },
  prevHash: 'aa',
  hash: 'bb',
  createdAt: new Date('2026-11-30T11:00:00.000Z'),
  actorName: 'Persona Ejemplo',
  targetName: null,
});

interface SetupOptions {
  permissions?: Permission[];
  page?: AuditEventPage;
  head?: AuditChainHead;
}

function setup(options: SetupOptions = {}) {
  const { permissions = [], page = { rows: [], nextBeforeSeq: null } } = options;
  const head = options.head ?? { lastSeq: 0n, lastHash: null, lastEventAt: null };
  const list = vi.fn<AuditEventReader['list']>(() => Promise.resolve(page));
  const chainHead = vi.fn(() => Promise.resolve(head));
  const reader: AuditEventReader = { list, chainHead };
  const denial = new DomainError('AUTHZ.PERMISSION', 'Action not allowed');
  const require = vi.fn((request: { permission: Permission }) =>
    permissions.includes(request.permission) ? Promise.resolve([]) : Promise.reject(denial),
  );
  const authorizer: AuditReadAuthorizer = {
    requireActiveMember: vi.fn(() => Promise.resolve({ id: READER_ID })),
    actorPermissions: vi.fn(() => Promise.resolve(new Set(permissions))),
    require,
  };
  const uow: UnitOfWork = { run: (fn) => fn(), runIndependent: (fn) => fn() };
  const useCase = new ReadAuditEvents({ reader, uow, authorizer, clock: { now: () => NOW } });
  return { useCase, list, chainHead, authorizer, require };
}

describe('ReadAuditEvents.list', () => {
  it('reads the whole organization with audit.read_all', async () => {
    const { useCase, list } = setup({ permissions: ['audit.read_all'] });

    await useCase.list({ range: '7d', limit: 25 });

    expect(list.mock.calls[0]?.[0]).toMatchObject({
      scope: { kind: 'organization' },
      resolveVaultNames: true,
    });
  });

  it('limits to the reader and its subtree with audit.read_scope, without vault names', async () => {
    const { useCase, list } = setup({ permissions: ['audit.read_scope'] });

    await useCase.list({ range: '7d', limit: 25 });

    expect(list.mock.calls[0]?.[0]).toMatchObject({
      scope: { kind: 'subtree', readerId: READER_ID },
      resolveVaultNames: false,
    });
  });

  it('uses the wider scope when the reader holds both permissions', async () => {
    const { useCase, list } = setup({ permissions: ['audit.read_scope', 'audit.read_all'] });

    await useCase.list({ range: '7d', limit: 25 });

    expect(list.mock.calls[0]?.[0]).toMatchObject({ scope: { kind: 'organization' } });
  });

  it('denies, through the authorization engine, a reader with neither permission and reads nothing', async () => {
    const { useCase, list, require } = setup({ permissions: [] });

    await expect(useCase.list({ range: '7d', limit: 25 })).rejects.toMatchObject({
      code: 'AUTHZ.PERMISSION',
    });

    expect(require).toHaveBeenCalledWith({ permission: 'audit.read_scope' });
    expect(list).not.toHaveBeenCalled();
  });

  it('never widens the scope when the permission appears between the two reads', async () => {
    const { useCase, list, require } = setup({ permissions: [] });
    require.mockResolvedValueOnce([]);

    await useCase.list({ range: '7d', limit: 25 });

    expect(list.mock.calls[0]?.[0]).toMatchObject({
      scope: { kind: 'subtree', readerId: READER_ID },
    });
  });

  it.each([
    ['24h', 24 * HOUR_MS],
    ['7d', 7 * 24 * HOUR_MS],
    ['30d', 30 * 24 * HOUR_MS],
  ] as const)('resolves the %s range against the server clock', async (range, windowMs) => {
    const { useCase, list } = setup({ permissions: ['audit.read_all'] });

    await useCase.list({ range, limit: 25 });

    expect(list.mock.calls[0]?.[0].since).toEqual(new Date(NOW.getTime() - windowMs));
  });

  it('trims the search and treats a blank one as no search', async () => {
    const { useCase, list } = setup({ permissions: ['audit.read_all'] });

    await useCase.list({ range: '7d', limit: 25, search: '  Sofía ' });
    await useCase.list({ range: '7d', limit: 25, search: '   ' });

    expect(list.mock.calls[0]?.[0].search).toBe('Sofía');
    expect(list.mock.calls[1]?.[0].search).toBeNull();
  });

  it('passes the category and the decoded cursor to the reader', async () => {
    const { useCase, list } = setup({ permissions: ['audit.read_all'] });

    await useCase.list({
      range: '30d',
      limit: 10,
      category: 'denied',
      cursor: encodeKeysetCursor(['42']),
    });

    expect(list.mock.calls[0]?.[0]).toMatchObject({
      category: 'denied',
      beforeSeq: 42n,
      limit: 10,
    });
  });

  it.each([
    ['not base64 json', '%%%'],
    ['a text part', encodeKeysetCursor(['abc'])],
    ['a negative number', encodeKeysetCursor(['-1'])],
    ['an injection attempt', encodeKeysetCursor(["1'; drop table audit_events; --"])],
    ['too many parts', encodeKeysetCursor(['1', '2'])],
    ['a number beyond bigint', encodeKeysetCursor(['9999999999999999999'])],
  ])('ignores a manipulated cursor (%s) and returns the first page', async (_label, cursor) => {
    const { useCase, list } = setup({ permissions: ['audit.read_all'] });

    await useCase.list({ range: '7d', limit: 25, cursor });

    expect(list.mock.calls[0]?.[0].beforeSeq).toBeNull();
  });

  it.each([
    ['the highest accepted', '999999999999999999', 999999999999999999n],
    ['a long legitimate one', '12345678', 12345678n],
  ])('accepts %s cursor', async (_label, seq, expected) => {
    const { useCase, list } = setup({ permissions: ['audit.read_all'] });

    await useCase.list({ range: '7d', limit: 25, cursor: encodeKeysetCursor([seq]) });

    expect(list.mock.calls[0]?.[0].beforeSeq).toBe(expected);
  });

  it.each([
    ['zero', '0'],
    ['leading zero', '01'],
  ])('ignores a cursor with %s', async (_label, seq) => {
    const { useCase, list } = setup({ permissions: ['audit.read_all'] });

    await useCase.list({ range: '7d', limit: 25, cursor: encodeKeysetCursor([seq]) });

    expect(list.mock.calls[0]?.[0].beforeSeq).toBeNull();
  });

  it('maps rows to the contract and encodes the next cursor', async () => {
    const { useCase } = setup({
      permissions: ['audit.read_all'],
      page: { rows: [sampleRow(7n)], nextBeforeSeq: 7n },
    });

    const result = await useCase.list({ range: '7d', limit: 1 });

    expect(result.nextCursor).toBe(encodeKeysetCursor(['7']));
    expect(result.events[0]).toMatchObject({
      seq: '7',
      createdAt: '2026-11-30T11:00:00.000Z',
      actor: { id: 'actor-1', displayName: 'Persona Ejemplo' },
      requestId: null,
      metadata: { limit: 30 },
    });
  });

  it('returns no cursor on the last page', async () => {
    const { useCase } = setup({
      permissions: ['audit.read_all'],
      page: { rows: [sampleRow(1n)], nextBeforeSeq: null },
    });

    const result = await useCase.list({ range: '7d', limit: 25 });

    expect(result.nextCursor).toBeNull();
  });
});

describe('ReadAuditEvents.chainSummary', () => {
  it('returns the head of the chain to a reader of the whole audit', async () => {
    const lastEventAt = new Date('2026-11-30T10:00:00.000Z');
    const { useCase } = setup({
      permissions: ['audit.read_all'],
      head: { lastSeq: 120n, lastHash: 'cc', lastEventAt },
    });

    await expect(useCase.chainSummary()).resolves.toEqual({
      totalEvents: '120',
      lastHash: 'cc',
      lastEventAt: lastEventAt.toISOString(),
    });
  });

  it('reports an empty chain with a zero count', async () => {
    const { useCase } = setup({ permissions: ['audit.read_all'] });

    await expect(useCase.chainSummary()).resolves.toEqual({
      totalEvents: '0',
      lastHash: null,
      lastEventAt: null,
    });
  });

  it('denies a reader of only their scope: the organization head is not theirs to see', async () => {
    const { useCase, chainHead } = setup({ permissions: ['audit.read_scope'] });

    await expect(useCase.chainSummary()).rejects.toMatchObject({ code: 'AUTHZ.PERMISSION' });

    expect(chainHead).not.toHaveBeenCalled();
  });
});
