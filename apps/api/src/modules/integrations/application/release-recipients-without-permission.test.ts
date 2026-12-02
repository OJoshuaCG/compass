/**
 * SENSIBLE (ruta protegida: integraciones, permisos y auditoría). Esta prueba la debe revisar una persona.
 * COD-27: quien pierde `alerts.security.manage` por un cambio de roles se desvincula con rastro; quien lo conserva
 * no se toca, una falla nunca desvincula a nadie y una organización con problemas no frena a las demás.
 */
import { describe, expect, it, vi } from 'vitest';

import { DomainError } from '../../../shared/kernel/index.js';
import type { OrganizationId, Rank, UserId } from '../../../shared/kernel/index.js';
import type { ScopeContext, TenantScope } from '../../organization/index.js';
import { ReleaseRecipientsWithoutPermission } from './release-recipients-without-permission.js';
import type { ReleaseRecipientsDeps } from './release-recipients-without-permission.js';

const ORG_A = '0198aaaa-0000-7000-8000-00000000000a' as OrganizationId;
const ORG_B = '0198aaaa-0000-7000-8000-00000000000b' as OrganizationId;
const ANA = { userId: 'user-ana' as UserId, rank: 1 as Rank };
const BETO = { userId: 'user-beto' as UserId, rank: 1 as Rank };

interface Options {
  readonly organizations?: readonly OrganizationId[];
  readonly linked?: Partial<Record<string, readonly { userId: UserId; rank: Rank }[]>>;
  readonly withoutPermission?: readonly string[];
  readonly failingOrganization?: OrganizationId;
  readonly permissionFails?: boolean;
  readonly auditFails?: boolean;
}

function build(options: Options = {}) {
  const organizations = options.organizations ?? [ORG_A];
  let current: OrganizationId = ORG_A;
  const unlinked: { organizationId: OrganizationId; userId: string }[] = [];
  const scope = {
    runAs: <T>(context: ScopeContext, fn: () => Promise<T>) => {
      current = context.organizationId;
      if (options.failingOrganization === context.organizationId) {
        return Promise.reject(new Error('db down'));
      }
      return fn();
    },
  } as unknown as TenantScope;
  const unlink = vi.fn((userId: string) => {
    unlinked.push({ organizationId: current, userId });
    return Promise.resolve();
  });
  const record = vi.fn<(event: Record<string, unknown>) => Promise<unknown>>(() =>
    Promise.resolve(
      options.auditFails === true
        ? { ok: false, error: new DomainError('AUDIT.METADATA_FIELD_NOT_ALLOWED', 'bad') }
        : { ok: true },
    ),
  );
  const deps = {
    organizations: { listIds: () => Promise.resolve(organizations) },
    scope,
    recipients: {
      listLinkedRecipients: () => Promise.resolve(options.linked?.[current] ?? [ANA, BETO]),
      unlink,
    },
    permission: {
      holdsPermission: (userId: string) =>
        options.permissionFails === true
          ? Promise.reject(new Error('roles unavailable'))
          : Promise.resolve(options.withoutPermission?.includes(userId) !== true),
    },
    audit: { record },
    ids: { next: () => 'request-1' },
  } as unknown as ReleaseRecipientsDeps;
  return { useCase: new ReleaseRecipientsWithoutPermission(deps), unlink, unlinked, record };
}

describe('ReleaseRecipientsWithoutPermission', () => {
  it('no toca a nadie si todas las personas vinculadas conservan el permiso', async () => {
    const { useCase, unlink, record } = build();

    const summary = await useCase.execute();

    expect(summary).toEqual({ organizations: 1, released: 0, failedOrganizations: [] });
    expect(unlink).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('desvincula solo a quien perdió el permiso y lo audita por el sistema, sin el chat', async () => {
    const { useCase, unlinked, record } = build({ withoutPermission: [ANA.userId] });

    const summary = await useCase.execute();

    expect(summary.released).toBe(1);
    expect(unlinked).toEqual([{ organizationId: ORG_A, userId: ANA.userId }]);
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      action: 'integration.recipient_unlinked',
      actorId: null,
      targetType: 'user',
      targetId: ANA.userId,
      outcome: 'success',
      metadata: { self: false, reason: 'permission_lost' },
    });
  });

  // SENSIBLE (revisión humana): una falla al leer los roles nunca desvincula a nadie.
  it('si no se puede decidir el permiso, no desvincula y reporta la organización sin su mensaje', async () => {
    const { useCase, unlink } = build({ permissionFails: true });

    const summary = await useCase.execute();

    expect(unlink).not.toHaveBeenCalled();
    expect(summary.failedOrganizations).toEqual([{ organizationId: ORG_A, reason: 'Error' }]);
    expect(JSON.stringify(summary)).not.toContain('roles unavailable');
  });

  it('si la auditoría falla, la desvinculación se revierte (la excepción sale de la transacción)', async () => {
    const { useCase } = build({ withoutPermission: [ANA.userId], auditFails: true });

    const summary = await useCase.execute();

    expect(summary.released).toBe(0);
    expect(summary.failedOrganizations).toHaveLength(1);
  });

  it('una organización con problemas no impide revisar a las demás', async () => {
    const { useCase, unlinked } = build({
      organizations: [ORG_A, ORG_B],
      failingOrganization: ORG_A,
      withoutPermission: [BETO.userId],
    });

    const summary = await useCase.execute();

    expect(summary.failedOrganizations.map((failure) => failure.organizationId)).toEqual([ORG_A]);
    expect(unlinked).toEqual([{ organizationId: ORG_B, userId: BETO.userId }]);
    expect(summary.released).toBe(1);
  });
});
