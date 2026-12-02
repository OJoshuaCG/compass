/**
 * SENSIBLE (ruta protegida: acceso a la bóveda). Esta prueba la debe revisar una persona.
 * Acceso de emergencia (COD-14): VIEW por una hora, solo con el permiso, con motivo escrito, avisando a quienes
 * gestionan la cuenta y dejando el evento en la auditoría.
 */
import { describe, expect, it, vi } from 'vitest';

import { DomainError, asOrganizationId, asUserId } from '../../../shared/kernel/index.js';
import type { UserId } from '../../../shared/kernel/index.js';
import type { Authorizer } from '../../access/index.js';
import { GrantEmergencyAccess } from './grant-emergency-access.js';
import type { ShareRecord } from './ports/share-repository.js';

const ACTOR_ID = asUserId('0198aaaa-0000-7000-8000-000000000001');
const MANAGER_ONE = asUserId('0198aaaa-0000-7000-8000-000000000011');
const MANAGER_TWO = asUserId('0198aaaa-0000-7000-8000-000000000012');
const ACCOUNT_ID = '0198cccc-0000-7000-8000-000000000001';
const NOW = new Date('2026-03-04T16:00:00.000Z');
const ONE_HOUR_MS = 60 * 60 * 1000;
const REASON = '  Cliente reporta cuenta bloqueada; Luis fuera de oficina  ';

function openShare(overrides: Partial<ShareRecord> = {}): ShareRecord {
  return {
    id: 'share-open',
    accountId: ACCOUNT_ID,
    granteeType: 'user',
    granteeId: ACTOR_ID,
    level: 'USE',
    expiresAt: null,
    grantedBy: MANAGER_ONE,
    createdAt: NOW,
    ...overrides,
  };
}

function build(
  options: {
    account?: { id: string; status: string } | null;
    open?: ShareRecord | null;
    managers?: readonly UserId[];
    requireRejection?: DomainError;
  } = {},
) {
  const insert = vi.fn(() => Promise.resolve());
  const revoke = vi.fn(() => Promise.resolve());
  const enqueue = vi.fn(() => Promise.resolve());
  const auditRecord = vi.fn((event: { action: string }) => Promise.resolve(event));
  const listLiveManagerIds = vi.fn(() =>
    Promise.resolve(options.managers ?? [MANAGER_ONE, MANAGER_TWO]),
  );
  const auditDenial = vi.fn(() => Promise.resolve());
  const require = vi.fn(() =>
    options.requireRejection === undefined
      ? Promise.resolve([])
      : Promise.reject(options.requireRejection),
  );
  const useCase = new GrantEmergencyAccess({
    context: {
      current: () => ({
        organizationId: asOrganizationId('0198dddd-0000-7000-8000-000000000001'),
        actorId: ACTOR_ID,
        requestId: 'req-1',
        sessionId: null,
        reauthAt: null,
      }),
    },
    uow: {
      run: <T>(fn: () => Promise<T>) => fn(),
      runIndependent: <T>(fn: () => Promise<T>) => fn(),
    },
    authorizer: { require, auditDenial } as unknown as Authorizer,
    accounts: {
      findByIdForUpdate: () =>
        Promise.resolve(
          options.account === undefined ? { id: ACCOUNT_ID, status: 'active' } : options.account,
        ),
    } as never,
    shares: {
      findOpenByGrantee: () => Promise.resolve(options.open ?? null),
      insert,
      revoke,
      listLiveManagerIds,
    } as never,
    notices: { enqueue },
    ids: { next: () => 'new-share-id' },
    audit: { record: auditRecord } as never,
    clock: { now: () => NOW },
  });
  return {
    useCase,
    insert,
    revoke,
    enqueue,
    auditRecord,
    listLiveManagerIds,
    require,
    auditDenial,
  };
}

describe('GrantEmergencyAccess', () => {
  it('concede VIEW por una hora, con el motivo recortado, a quien lo pide', async () => {
    const { useCase, insert, require } = build();

    const result = await useCase.grant(ACCOUNT_ID, REASON);

    expect(result).toEqual({
      ok: true,
      value: { expiresAt: new Date(NOW.getTime() + ONE_HOUR_MS).toISOString() },
    });
    expect(require).toHaveBeenCalledWith({ permission: 'vault.emergency_access' });
    expect(insert).toHaveBeenCalledWith({
      id: 'new-share-id',
      accountId: ACCOUNT_ID,
      granteeType: 'user',
      granteeId: ACTOR_ID,
      level: 'VIEW',
      expiresAt: new Date(NOW.getTime() + ONE_HOUR_MS),
      grantedBy: ACTOR_ID,
      reason: 'Cliente reporta cuenta bloqueada; Luis fuera de oficina',
    });
  });

  // SENSIBLE (revisión humana): jamás concede más que VIEW (sin MANAGE no exporta, comparte ni edita).
  it('nunca concede un nivel distinto de VIEW', async () => {
    const { useCase, insert } = build();

    await useCase.grant(ACCOUNT_ID, REASON);

    const [share] = insert.mock.calls[0] as unknown as [{ level: string }];
    expect(share.level).toBe('VIEW');
  });

  // SENSIBLE (revisión humana): nadie se concede acceso en silencio.
  it('avisa a cada persona que gestiona la cuenta y lo deja en la auditoría con el motivo', async () => {
    const { useCase, enqueue, auditRecord, listLiveManagerIds } = build();

    await useCase.grant(ACCOUNT_ID, REASON);

    expect(listLiveManagerIds).toHaveBeenCalledWith(ACCOUNT_ID, NOW, ACTOR_ID);
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(enqueue).toHaveBeenCalledWith({ userId: MANAGER_ONE, occurredAt: NOW });
    expect(enqueue).toHaveBeenCalledWith({ userId: MANAGER_TWO, occurredAt: NOW });
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'share.emergency_granted',
        actorId: ACTOR_ID,
        targetType: 'account',
        targetId: ACCOUNT_ID,
        outcome: 'success',
        metadata: {
          level: 'VIEW',
          expiresAt: new Date(NOW.getTime() + ONE_HOUR_MS).toISOString(),
          reason: 'Cliente reporta cuenta bloqueada; Luis fuera de oficina',
          notified: 2,
        },
      }),
    );
  });

  it('sin quien gestione la cuenta no avisa a nadie pero igual audita', async () => {
    const { useCase, enqueue, auditRecord } = build({ managers: [] });

    const result = await useCase.grant(ACCOUNT_ID, REASON);

    expect(result.ok).toBe(true);
    expect(enqueue).not.toHaveBeenCalled();
    const [recorded] = auditRecord.mock.calls[0] as unknown as [{ metadata: { notified: number } }];
    expect(recorded.metadata.notified).toBe(0);
  });

  // SENSIBLE (revisión humana): sin el permiso (o sin reautenticación) el motor niega y no cambia nada.
  it('si el motor de autorización niega, no cambia nada', async () => {
    const { useCase, insert, enqueue, auditRecord } = build({
      requireRejection: new DomainError('AUTHZ.REAUTH_REQUIRED', 'Reauthentication required'),
    });

    await expect(useCase.grant(ACCOUNT_ID, REASON)).rejects.toMatchObject({
      code: 'AUTHZ.REAUTH_REQUIRED',
    });

    expect(insert).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(auditRecord).not.toHaveBeenCalled();
  });

  // SENSIBLE (revisión humana): quien sondea cuentas con este permiso no pasa sin dejar rastro.
  it('una cuenta inexistente, una archivada y un acceso ya vigente se niegan Y se auditan como negación', async () => {
    const missing = build({ account: null });
    const archived = build({ account: { id: ACCOUNT_ID, status: 'archived' } });
    const alreadyThere = build({ open: openShare() });

    const results = [
      await missing.useCase.grant(ACCOUNT_ID, REASON),
      await archived.useCase.grant(ACCOUNT_ID, REASON),
      await alreadyThere.useCase.grant(ACCOUNT_ID, REASON),
    ];

    expect(results.map((result) => (result.ok ? '' : result.error.code))).toEqual([
      'NOT_FOUND',
      'ACCOUNT.ARCHIVED',
      'SHARE.ALREADY_EXISTS',
    ]);
    for (const [test, code] of [
      [missing, 'NOT_FOUND'],
      [archived, 'ACCOUNT.ARCHIVED'],
      [alreadyThere, 'SHARE.ALREADY_EXISTS'],
    ] as const) {
      expect(test.insert).not.toHaveBeenCalled();
      expect(test.auditDenial).toHaveBeenCalledWith({
        code,
        permission: 'vault.emergency_access',
        targetAccountId: ACCOUNT_ID,
      });
    }
  });

  // SENSIBLE (revisión humana): no pisa un acceso directo vigente (ni lo baja ni lo amplía).
  it('si ya tiene un acceso directo vigente se niega con SHARE.ALREADY_EXISTS y no toca nada', async () => {
    const { useCase, insert, revoke, enqueue, auditRecord } = build({ open: openShare() });

    const result = await useCase.grant(ACCOUNT_ID, REASON);

    expect(result.ok ? '' : result.error.code).toBe('SHARE.ALREADY_EXISTS');
    expect(insert).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('si el acceso directo ya venció sin revocar, lo cierra y concede el de emergencia', async () => {
    const { useCase, insert, revoke } = build({
      open: openShare({ expiresAt: new Date(NOW.getTime() - 1000) }),
    });

    const result = await useCase.grant(ACCOUNT_ID, REASON);

    expect(result.ok).toBe(true);
    expect(revoke).toHaveBeenCalledWith('share-open', NOW, ACTOR_ID);
    expect(insert).toHaveBeenCalledTimes(1);
  });
});
