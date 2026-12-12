/**
 * SENSIBLE (ruta protegida: integraciones y autorización). Esta prueba la debe revisar una persona.
 * Destinatarios de los avisos de seguridad (COD-25): permiso en cada acción, jerarquía sobre otras personas, el
 * código solo se guarda como huella y nunca se audita, y repetir una baja no escribe.
 */
import { describe, expect, it, vi } from 'vitest';

import { DomainError } from '../../../shared/kernel/index.js';
import type { OrganizationId, UserId } from '../../../shared/kernel/index.js';
import { LINK_CODE_TTL_MS } from '../domain/alert-recipient.js';
import { ManageAlertRecipients } from './manage-alert-recipients.js';
import type { ManageAlertRecipientsDeps } from './manage-alert-recipients.js';
import type { AlertRecipientRecord } from './ports/alert-recipient-store.js';

const ORGANIZATION_ID = 'org-1' as OrganizationId;
const ACTOR_ID = 'user-1' as UserId;
const OTHER_ID = 'user-2' as UserId;
const NOW = new Date('2026-12-02T10:00:00.000Z');
const FIXED_BYTES = new Uint8Array(16).fill(0xab);
const FIXED_CODE = 'ab'.repeat(16);
const FAKE_HASH = new Uint8Array(32).fill(7);

function recipient(overrides: Partial<AlertRecipientRecord> = {}): AlertRecipientRecord {
  return {
    userId: ACTOR_ID,
    displayName: 'Persona de prueba',
    status: 'linked',
    eventCodes: ['totp_exported'],
    linkExpiresAt: null,
    linkedAt: NOW,
    ...overrides,
  };
}

interface Options {
  readonly existing?: AlertRecipientRecord | null;
  readonly hasSecurityChannel?: boolean;
  readonly denyTargets?: boolean;
  readonly denyAll?: boolean;
}

function build(options: Options = {}) {
  const existing = options.existing === undefined ? recipient() : options.existing;
  const store = {
    list: vi.fn(() => Promise.resolve([recipient(), recipient({ userId: OTHER_ID })])),
    findForUpdate: vi.fn(() => Promise.resolve(existing)),
    startLink: vi.fn<(userId: string, hash: Uint8Array, expiresAt: Date) => Promise<void>>(() =>
      Promise.resolve(),
    ),
    unlink: vi.fn(() => Promise.resolve()),
    setEventCodes: vi.fn(() => Promise.resolve()),
  };
  const require = vi.fn(({ targetUserId }: { permission: string; targetUserId?: string }) => {
    const denied =
      options.denyAll === true || (options.denyTargets === true && targetUserId !== undefined);
    return denied
      ? Promise.reject(new DomainError('AUTHZ.PERMISSION', 'Action not allowed'))
      : Promise.resolve([]);
  });
  const requireActiveMember = vi.fn(() =>
    options.denyAll === true
      ? Promise.reject(new DomainError('AUTHZ.SESSION', 'Authenticated session required'))
      : Promise.resolve({ id: ACTOR_ID }),
  );
  const record = vi.fn<(event: Record<string, unknown>) => Promise<{ ok: true }>>(() =>
    Promise.resolve({ ok: true }),
  );
  const sha256 = vi.fn<(data: Uint8Array) => Uint8Array>(() => FAKE_HASH);
  const deps = {
    context: {
      current: () => ({
        organizationId: ORGANIZATION_ID,
        actorId: ACTOR_ID,
        requestId: 'req-1',
        reauthAt: NOW,
      }),
    },
    uow: { run: <T>(fn: () => Promise<T>) => fn() },
    authorizer: { require, requireActiveMember },
    recipients: store,
    integrations: {
      findActiveByKind: vi.fn(() =>
        Promise.resolve(options.hasSecurityChannel === false ? null : { id: 'channel-1' }),
      ),
    },
    primitives: { randomBytes: () => FIXED_BYTES, sha256 },
    audit: { record },
    clock: { now: () => NOW },
  } as unknown as ManageAlertRecipientsDeps;
  return {
    useCase: new ManageAlertRecipients(deps),
    store,
    require,
    requireActiveMember,
    record,
    sha256,
  };
}

describe('ManageAlertRecipients.list', () => {
  it('exige el permiso y marca la fila propia', async () => {
    const { useCase, require } = build();

    const result = await useCase.list();

    expect(require).toHaveBeenCalledWith({ permission: 'alerts.security.manage' });
    expect(result.ok && result.value.map((row) => row.isSelf)).toEqual([true, false]);
  });

  it('sin el permiso se niega y no lee nada', async () => {
    const { useCase, store } = build({ denyAll: true });

    await expect(useCase.list()).rejects.toMatchObject({ code: 'AUTHZ.PERMISSION' });
    expect(store.list).not.toHaveBeenCalled();
  });
});

describe('ManageAlertRecipients.startLink', () => {
  it('guarda solo la huella del código, caduca a los 15 minutos y no audita el código', async () => {
    const { useCase, store, record, sha256 } = build();

    const result = await useCase.startLink();

    expect(result).toEqual({
      ok: true,
      value: { code: FIXED_CODE, expiresAt: new Date(NOW.getTime() + LINK_CODE_TTL_MS) },
    });
    expect(new TextDecoder().decode(sha256.mock.calls[0]?.[0])).toBe(FIXED_CODE);
    expect(store.startLink).toHaveBeenCalledWith(
      ACTOR_ID,
      FAKE_HASH,
      new Date(NOW.getTime() + LINK_CODE_TTL_MS),
    );
    expect(record).toHaveBeenCalledOnce();
    expect(JSON.stringify(record.mock.calls)).not.toContain(FIXED_CODE);
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      action: 'integration.recipient_link_started',
      targetId: ACTOR_ID,
      metadata: { replacedLink: true },
    });
  });

  it('avisa en la auditoría si reiniciar el vínculo borra un chat ya vinculado', async () => {
    const fresh = build({ existing: null });
    await fresh.useCase.startLink();
    expect(fresh.record.mock.calls[0]?.[0]).toMatchObject({ metadata: { replacedLink: false } });
  });

  it('sin bot de seguridad configurado no genera código ni escribe', async () => {
    const { useCase, store, record } = build({ hasSecurityChannel: false });

    const result = await useCase.startLink();

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'INTEGRATIONS.SECURITY_CHANNEL_MISSING' },
    });
    expect(store.startLink).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('sin el permiso se niega antes de escribir', async () => {
    const { useCase, store } = build({ denyAll: true });

    await expect(useCase.startLink()).rejects.toMatchObject({ code: 'AUTHZ.PERMISSION' });
    expect(store.startLink).not.toHaveBeenCalled();
  });
});

describe('ManageAlertRecipients: la auditoría es parte de la acción', () => {
  // SENSIBLE (revisión humana): si la auditoría falla, la acción falla (GO-3) y la unidad de trabajo se revierte.
  it('si la auditoría devuelve un error, la acción lanza para que se revierta', async () => {
    const { useCase, record } = build();
    record.mockResolvedValueOnce({
      ok: false,
      error: new DomainError('AUDIT.METADATA_FIELD_NOT_ALLOWED', 'bad'),
    } as unknown as { ok: true });

    await expect(useCase.unlink(ACTOR_ID)).rejects.toMatchObject({
      code: 'AUDIT.METADATA_FIELD_NOT_ALLOWED',
    });
  });
});

describe('ManageAlertRecipients.unlink', () => {
  // SENSIBLE (revisión humana): quien perdió el permiso puede retirar su propio chat (dato personal).
  it('darse de baja uno mismo solo pide ser una persona activa, sin el permiso', async () => {
    const { useCase, store, require, requireActiveMember, record } = build();

    await useCase.unlink(ACTOR_ID);

    expect(requireActiveMember).toHaveBeenCalledOnce();
    expect(require).not.toHaveBeenCalled();
    expect(store.unlink).toHaveBeenCalledWith(ACTOR_ID);
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      action: 'integration.recipient_unlinked',
      metadata: { self: true },
    });
  });

  // SENSIBLE (revisión humana): quitar a otra persona pasa por la jerarquía del motor; quien no la gestiona no puede.
  it('quitar a otra persona pide la jerarquía y, si el motor la niega, no escribe', async () => {
    const { useCase, store, require, record } = build({ denyTargets: true });

    await expect(useCase.unlink(OTHER_ID)).rejects.toMatchObject({ code: 'AUTHZ.PERMISSION' });

    expect(require).toHaveBeenCalledWith({
      permission: 'alerts.security.manage',
      targetUserId: OTHER_ID,
    });
    expect(store.unlink).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('una persona que nunca se registró responde NOT_FOUND', async () => {
    const { useCase, store } = build({ existing: null });

    const result = await useCase.unlink(ACTOR_ID);

    expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(store.unlink).not.toHaveBeenCalled();
  });

  it('repetir la baja no escribe ni audita', async () => {
    const { useCase, store, record } = build({ existing: recipient({ status: 'unlinked' }) });

    const result = await useCase.unlink(ACTOR_ID);

    expect(result.ok).toBe(true);
    expect(store.unlink).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});

describe('ManageAlertRecipients.setOwnEventCodes', () => {
  it('guarda los eventos sin repetir y en el orden de la lista cerrada', async () => {
    const { useCase, store, record } = build();

    await useCase.setOwnEventCodes(['root_transfer', 'totp_exported', 'root_transfer']);

    expect(store.setEventCodes).toHaveBeenCalledWith(ACTOR_ID, ['totp_exported', 'root_transfer']);
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      action: 'integration.recipient_events_updated',
      targetId: ACTOR_ID,
      metadata: { eventCodes: 'totp_exported,root_transfer' },
    });
  });

  it.each([[[]], [['inventado']], [['totp_exported', 'inventado']]])(
    'rechaza %j sin escribir',
    async (codes) => {
      const { useCase, store, record } = build();

      const result = await useCase.setOwnEventCodes(codes);

      expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION.FAILED' } });
      expect(store.setEventCodes).not.toHaveBeenCalled();
      expect(record).not.toHaveBeenCalled();
    },
  );

  it('una sesión que no es de una persona activa se niega y no escribe', async () => {
    const { useCase, store } = build({ denyAll: true });

    await expect(useCase.setOwnEventCodes(['totp_exported'])).rejects.toMatchObject({
      code: 'AUTHZ.SESSION',
    });
    expect(store.setEventCodes).not.toHaveBeenCalled();
  });

  it('quien nunca se registró recibe NOT_FOUND', async () => {
    const { useCase } = build({ existing: null });

    const result = await useCase.setOwnEventCodes(['totp_exported']);

    expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});
