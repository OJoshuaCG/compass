/**
 * SENSIBLE (ruta protegida: acceso a la bóveda y autorización). Esta prueba la debe revisar una persona.
 * Acceso temporal con aprobación (COD-6): nadie decide su propia solicitud, decidir exige el permiso y MANAGE sobre la
 * cuenta, una solicitud se decide una sola vez y toda decisión (y toda negación) queda en la auditoría.
 */
import type { ShareLevel } from '@iam/contracts';
import { describe, expect, it, vi } from 'vitest';

import { DomainError, asOrganizationId, asUserId } from '../../../shared/kernel/index.js';
import type { UserId } from '../../../shared/kernel/index.js';
import type { Authorizer } from '../../access/index.js';
import { ManageAccessRequests } from './manage-access-requests.js';
import type {
  AccessRequestRecord,
  AccessRequestView,
  NewAccessRequest,
} from './ports/access-request-repository.js';
import type { ShareRecord } from './ports/share-repository.js';

const REQUESTER_ID = asUserId('0198aaaa-0000-7000-8000-000000000001');
const APPROVER_ID = asUserId('0198aaaa-0000-7000-8000-000000000002');
const MANAGER_TWO = asUserId('0198aaaa-0000-7000-8000-000000000012');
const ACCOUNT_ID = '0198cccc-0000-7000-8000-000000000001';
const REQUEST_ID = '0198eeee-0000-7000-8000-000000000001';
const NOW = new Date('2026-03-04T16:00:00.000Z');
const FOUR_HOURS_MINUTES = 240;
const MILLISECONDS_PER_MINUTE = 60 * 1000;
const REASON = '  Auditoría trimestral de contenido  ';

interface Options {
  actorId?: UserId;
  account?: { id: string; status: string } | null;
  levels?: Record<string, ShareLevel | null>;
  stored?: Partial<AccessRequestRecord> | null;
  pending?: AccessRequestRecord | null;
  open?: ShareRecord | null;
  requesterActive?: boolean;
  managers?: readonly UserId[];
  requireRejection?: DomainError;
  mine?: readonly AccessRequestView[];
}

function storedRequest(overrides: Partial<AccessRequestRecord> = {}): AccessRequestRecord {
  return {
    id: REQUEST_ID,
    accountId: ACCOUNT_ID,
    requesterId: REQUESTER_ID,
    level: 'VIEW',
    reason: 'Auditoría trimestral de contenido',
    durationMinutes: FOUR_HOURS_MINUTES,
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    shareId: null,
    createdAt: NOW,
    ...overrides,
  };
}

function build(options: Options = {}) {
  const actorId = options.actorId ?? APPROVER_ID;
  const calls = {
    insertRequest: vi.fn<(request: NewAccessRequest) => Promise<void>>(() => Promise.resolve()),
    insertShare: vi.fn<(share: { level: string; expiresAt: Date | null }) => Promise<void>>(() =>
      Promise.resolve(),
    ),
    revoke: vi.fn(() => Promise.resolve()),
    markApproved: vi.fn(() => Promise.resolve()),
    markDenied: vi.fn(() => Promise.resolve()),
    markCancelled: vi.fn(() => Promise.resolve()),
    enqueue: vi.fn(() => Promise.resolve()),
    auditRecord: vi.fn((event: { action: string }) => Promise.resolve(event)),
    auditDenial: vi.fn(() => Promise.resolve()),
    require: vi.fn(() =>
      options.requireRejection === undefined
        ? Promise.resolve([])
        : Promise.reject(options.requireRejection),
    ),
  };
  const stored = options.stored === null ? null : storedRequest(options.stored);
  const view = (record: AccessRequestRecord): AccessRequestView => ({
    ...record,
    accountName: 'Pinterest',
    requesterName: 'Sofía',
    expiresAt: null,
  });
  const useCase = new ManageAccessRequests({
    context: {
      current: () => ({
        organizationId: asOrganizationId('0198dddd-0000-7000-8000-000000000001'),
        actorId,
        requestId: 'req-1',
        sessionId: null,
        reauthAt: null,
      }),
    },
    uow: {
      run: <T>(fn: () => Promise<T>) => fn(),
      runIndependent: <T>(fn: () => Promise<T>) => fn(),
    },
    authorizer: {
      require: calls.require,
      requireActiveMember: () => Promise.resolve({ id: actorId }),
      auditDenial: calls.auditDenial,
    } as unknown as Authorizer,
    accounts: {
      findByIdForUpdate: () =>
        Promise.resolve(
          options.account === undefined ? { id: ACCOUNT_ID, status: 'active' } : options.account,
        ),
      effectiveLevel: (_accountId: string, userId: string) =>
        Promise.resolve(options.levels?.[userId] ?? null),
    } as never,
    shares: {
      findOpenByGrantee: () => Promise.resolve(options.open ?? null),
      insert: calls.insertShare,
      revoke: calls.revoke,
      userIsActive: () => Promise.resolve(options.requesterActive ?? true),
      listLiveManagerIds: () => Promise.resolve(options.managers ?? [APPROVER_ID, MANAGER_TWO]),
    } as never,
    requests: {
      insert: calls.insertRequest,
      findByIdForUpdate: () => Promise.resolve(stored),
      findPending: () => Promise.resolve(options.pending ?? null),
      findViewById: () => Promise.resolve(stored === null ? view(storedRequest()) : view(stored)),
      markApproved: calls.markApproved,
      markDenied: calls.markDenied,
      markCancelled: calls.markCancelled,
      listByRequester: () => Promise.resolve(options.mine ?? []),
    } as never,
    notices: { enqueue: calls.enqueue },
    ids: { next: () => REQUEST_ID },
    audit: { record: calls.auditRecord } as never,
    clock: { now: () => NOW },
  });
  return { useCase, calls };
}

const createInput = {
  accountId: ACCOUNT_ID,
  level: 'VIEW' as const,
  reason: REASON,
  durationMinutes: FOUR_HOURS_MINUTES,
};

const approverOptions: Options = {
  levels: { [APPROVER_ID]: 'MANAGE' },
  stored: {},
};

describe('ManageAccessRequests.create', () => {
  it('registra la solicitud con el motivo recortado, avisa a quienes gestionan y la audita', async () => {
    const { useCase, calls } = build({ actorId: REQUESTER_ID });

    const result = await useCase.create(createInput);

    expect(result.ok).toBe(true);
    expect(calls.insertRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        requesterId: REQUESTER_ID,
        level: 'VIEW',
        reason: 'Auditoría trimestral de contenido',
        durationMinutes: FOUR_HOURS_MINUTES,
      }),
    );
    expect(calls.enqueue).toHaveBeenCalledTimes(2);
    expect(calls.auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'access_request.created',
        metadata: expect.objectContaining({ notified: 2 }) as unknown,
      }),
    );
  });

  it('se niega si la cuenta no existe o está archivada', async () => {
    const missing = await build({ actorId: REQUESTER_ID, account: null }).useCase.create(
      createInput,
    );
    const archived = await build({
      actorId: REQUESTER_ID,
      account: { id: ACCOUNT_ID, status: 'archived' },
    }).useCase.create(createInput);

    expect(missing).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(archived).toMatchObject({ ok: false, error: { code: 'ACCOUNT.ARCHIVED' } });
  });

  it('se niega si ya tiene ese nivel o uno mayor, pero deja pedir uno superior', async () => {
    const already = await build({
      actorId: REQUESTER_ID,
      levels: { [REQUESTER_ID]: 'EDIT' },
    }).useCase.create(createInput);
    const higher = await build({
      actorId: REQUESTER_ID,
      levels: { [REQUESTER_ID]: 'USE' },
    }).useCase.create(createInput);

    expect(already).toMatchObject({
      ok: false,
      error: { code: 'ACCESS_REQUEST.ALREADY_HAS_ACCESS' },
    });
    expect(higher.ok).toBe(true);
  });

  it('se niega si ya tiene un acceso directo vigente de otro nivel, pero no si venció', async () => {
    const direct: ShareRecord = {
      id: 'share-direct',
      accountId: ACCOUNT_ID,
      granteeType: 'user',
      granteeId: REQUESTER_ID,
      level: 'USE',
      expiresAt: null,
      grantedBy: APPROVER_ID,
      createdAt: NOW,
    };
    const live = await build({
      actorId: REQUESTER_ID,
      levels: { [REQUESTER_ID]: 'USE' },
      open: direct,
    }).useCase.create(createInput);
    const expired = await build({
      actorId: REQUESTER_ID,
      levels: { [REQUESTER_ID]: 'USE' },
      open: { ...direct, expiresAt: new Date(NOW.getTime() - MILLISECONDS_PER_MINUTE) },
    }).useCase.create(createInput);

    expect(live).toMatchObject({ ok: false, error: { code: 'SHARE.ALREADY_EXISTS' } });
    expect(expired.ok).toBe(true);
  });

  it('se niega si ya hay una solicitud pendiente para esa cuenta', async () => {
    const { useCase, calls } = build({ actorId: REQUESTER_ID, pending: storedRequest() });

    const result = await useCase.create(createInput);

    expect(result).toMatchObject({ ok: false, error: { code: 'ACCESS_REQUEST.ALREADY_PENDING' } });
    expect(calls.insertRequest).not.toHaveBeenCalled();
  });
});

describe('ManageAccessRequests.approve', () => {
  it('crea la compartición con vencimiento, marca la solicitud y audita la aprobación', async () => {
    const { useCase, calls } = build(approverOptions);

    const result = await useCase.approve(REQUEST_ID);

    expect(result.ok).toBe(true);
    const expectedExpiry = new Date(NOW.getTime() + FOUR_HOURS_MINUTES * MILLISECONDS_PER_MINUTE);
    expect(calls.insertShare).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'VIEW', expiresAt: expectedExpiry }),
    );
    expect(calls.markApproved).toHaveBeenCalled();
    expect(calls.auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'access_request.approved' }),
    );
  });

  // SENSIBLE (revisión humana): sin esta regla quien pide un acceso puede dárselo a sí mismo.
  it('nadie aprueba su propia solicitud, ni con el permiso y MANAGE: se niega y se audita', async () => {
    const { useCase, calls } = build({
      actorId: REQUESTER_ID,
      levels: { [REQUESTER_ID]: 'MANAGE' },
      stored: {},
    });

    const result = await useCase.approve(REQUEST_ID);

    expect(result).toMatchObject({ ok: false, error: { code: 'ACCESS_REQUEST.SELF_DECISION' } });
    expect(calls.insertShare).not.toHaveBeenCalled();
    expect(calls.markApproved).not.toHaveBeenCalled();
    expect(calls.auditDenial).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'ACCESS_REQUEST.SELF_DECISION' }),
    );
  });

  it('sin el permiso de aprobar no hace nada', async () => {
    const { useCase, calls } = build({
      ...approverOptions,
      requireRejection: new DomainError('AUTHZ.PERMISSION', 'Action not allowed'),
    });

    await expect(useCase.approve(REQUEST_ID)).rejects.toMatchObject({ code: 'AUTHZ.PERMISSION' });
    expect(calls.insertShare).not.toHaveBeenCalled();
  });

  // SENSIBLE (revisión humana): el permiso solo no basta, hay que gestionar la cuenta concreta.
  it('sin MANAGE sobre la cuenta se niega y se audita; sin ningún acceso responde NOT_FOUND', async () => {
    const insufficient = build({ levels: { [APPROVER_ID]: 'EDIT' }, stored: {} });
    const hidden = build({ levels: {}, stored: {} });

    expect(await insufficient.useCase.approve(REQUEST_ID)).toMatchObject({
      ok: false,
      error: { code: 'AUTHZ.SHARE' },
    });
    expect(insufficient.calls.auditDenial).toHaveBeenCalled();
    expect(insufficient.calls.insertShare).not.toHaveBeenCalled();
    expect(await hidden.useCase.approve(REQUEST_ID)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('quien no gestiona la cuenta no averigua el estado de una solicitud ajena', async () => {
    const { useCase } = build({ levels: {}, stored: { status: 'approved' } });

    expect(await useCase.approve(REQUEST_ID)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('una solicitud ya decidida no se vuelve a decidir', async () => {
    const { useCase, calls } = build({ ...approverOptions, stored: { status: 'approved' } });

    const result = await useCase.approve(REQUEST_ID);

    expect(result).toMatchObject({ ok: false, error: { code: 'ACCESS_REQUEST.NOT_PENDING' } });
    expect(calls.insertShare).not.toHaveBeenCalled();
  });

  it('no pisa un acceso directo vigente, pero cierra uno vencido sin revocar', async () => {
    const live: ShareRecord = {
      id: 'share-live',
      accountId: ACCOUNT_ID,
      granteeType: 'user',
      granteeId: REQUESTER_ID,
      level: 'USE',
      expiresAt: null,
      grantedBy: APPROVER_ID,
      createdAt: NOW,
    };
    const refused = build({ ...approverOptions, open: live });
    const replaced = build({
      ...approverOptions,
      open: { ...live, expiresAt: new Date(NOW.getTime() - MILLISECONDS_PER_MINUTE) },
    });

    expect(await refused.useCase.approve(REQUEST_ID)).toMatchObject({
      ok: false,
      error: { code: 'SHARE.ALREADY_EXISTS' },
    });
    expect(refused.calls.insertShare).not.toHaveBeenCalled();
    expect((await replaced.useCase.approve(REQUEST_ID)).ok).toBe(true);
    expect(replaced.calls.revoke).toHaveBeenCalled();
  });

  it('se niega si quien pidió ya no está activo o la cuenta se archivó', async () => {
    const inactive = await build({ ...approverOptions, requesterActive: false }).useCase.approve(
      REQUEST_ID,
    );
    const archived = await build({
      ...approverOptions,
      account: { id: ACCOUNT_ID, status: 'archived' },
    }).useCase.approve(REQUEST_ID);

    expect(inactive).toMatchObject({ ok: false, error: { code: 'SHARE.GRANTEE_INVALID' } });
    expect(archived).toMatchObject({ ok: false, error: { code: 'ACCOUNT.ARCHIVED' } });
  });
});

describe('ManageAccessRequests.deny', () => {
  it('marca la solicitud como rechazada, no crea compartición y audita', async () => {
    const { useCase, calls } = build(approverOptions);

    const result = await useCase.deny(REQUEST_ID);

    expect(result.ok).toBe(true);
    expect(calls.markDenied).toHaveBeenCalled();
    expect(calls.insertShare).not.toHaveBeenCalled();
    expect(calls.auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'access_request.denied' }),
    );
  });

  it('quien pidió no rechaza su propia solicitud (para eso está cancelar)', async () => {
    const { useCase, calls } = build({
      actorId: REQUESTER_ID,
      levels: { [REQUESTER_ID]: 'MANAGE' },
      stored: {},
    });

    expect(await useCase.deny(REQUEST_ID)).toMatchObject({
      ok: false,
      error: { code: 'ACCESS_REQUEST.SELF_DECISION' },
    });
    expect(calls.markDenied).not.toHaveBeenCalled();
  });
});

describe('ManageAccessRequests.cancel', () => {
  it('quien pidió retira su solicitud pendiente y queda auditado', async () => {
    const { useCase, calls } = build({ actorId: REQUESTER_ID, stored: {} });

    const result = await useCase.cancel(REQUEST_ID);

    expect(result.ok).toBe(true);
    expect(calls.markCancelled).toHaveBeenCalled();
    expect(calls.auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'access_request.cancelled' }),
    );
  });

  it('una solicitud ajena responde igual que una inexistente y no se toca', async () => {
    const { useCase, calls } = build({ actorId: MANAGER_TWO, stored: {} });

    expect(await useCase.cancel(REQUEST_ID)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(calls.markCancelled).not.toHaveBeenCalled();
  });

  it('una solicitud ya decidida no se cancela', async () => {
    const { useCase } = build({ actorId: REQUESTER_ID, stored: { status: 'approved' } });

    expect(await useCase.cancel(REQUEST_ID)).toMatchObject({
      ok: false,
      error: { code: 'ACCESS_REQUEST.NOT_PENDING' },
    });
  });
});

describe('ManageAccessRequests.listMine', () => {
  it('muestra como vencida una solicitud aprobada cuyo acceso ya venció, y deja el resto como está', async () => {
    const approved = (id: string, expiresAt: Date): AccessRequestView => ({
      ...storedRequest({ id, status: 'approved' }),
      accountName: 'Pinterest',
      requesterName: 'Sofía',
      expiresAt,
    });
    const { useCase } = build({
      actorId: REQUESTER_ID,
      mine: [
        approved('vencida', new Date(NOW.getTime() - MILLISECONDS_PER_MINUTE)),
        approved('vigente', new Date(NOW.getTime() + MILLISECONDS_PER_MINUTE)),
      ],
    });

    const statuses = (await useCase.listMine()).map((request) => [request.id, request.status]);

    expect(statuses).toEqual([
      ['vencida', 'expired'],
      ['vigente', 'approved'],
    ]);
  });
});
