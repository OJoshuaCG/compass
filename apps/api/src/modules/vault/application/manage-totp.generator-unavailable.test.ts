/**
 * SENSIBLE (ruta protegida: revelación y generación de secretos). Esta prueba la debe revisar una persona.
 * COD-4, ADR 0053: si el proceso que genera los códigos no responde, la API falla cerrada. No genera el código
 * por su cuenta (eso volvería a descifrar semillas en la API), deja un evento de fallo y no cuenta para el tope.
 */
import { describe, expect, it, vi } from 'vitest';

import { DomainError, asOrganizationId, asUserId, err, ok } from '../../../shared/kernel/index.js';
import type { Authorizer } from '../../access/index.js';
import type { SecretCipher } from '../../crypto/index.js';
import { InMemoryTotpConfirmAttemptStore } from '../infrastructure/in-memory-totp-confirm-attempt-store.js';
import { ManageTotp } from './manage-totp.js';
import type { ManageTotpDeps } from './manage-totp.js';
import type { TotpCodeSource } from './ports/totp-code-source.js';

const ACTOR_ID = asUserId('0198aaaa-0000-7000-8000-000000000001');
const CREDENTIAL_ID = '0198bbbb-0000-7000-8000-000000000001';
const ACCOUNT_ID = '0198cccc-0000-7000-8000-000000000001';
const ORGANIZATION_ID = asOrganizationId('0198dddd-0000-7000-8000-000000000001');
const NOW = new Date('2026-03-04T16:00:10.000Z');
const NEAR_END_OF_STEP = new Date('2026-03-04T16:00:27.000Z');

const UNAVAILABLE = new DomainError(
  'CREDENTIAL.TOTP_GENERATOR_UNAVAILABLE',
  'The code generator is not available',
);

function build(codes: TotpCodeSource, now: Date = NOW) {
  const auditRecord = vi.fn((event: { action: string; outcome: string }) => Promise.resolve(event));
  const generatorCodeAt = vi.fn(() => '000000');
  const deps = {
    context: {
      current: () => ({
        organizationId: ORGANIZATION_ID,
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
    authorizer: {
      require: () => Promise.resolve([]),
      auditDenial: () => Promise.resolve(),
    } as unknown as Authorizer,
    accounts: {
      findById: () => Promise.resolve({ id: ACCOUNT_ID, status: 'active' }),
      effectiveLevel: () => Promise.resolve('USE'),
    },
    credentials: {
      findById: () =>
        Promise.resolve({ id: CREDENTIAL_ID, accountId: ACCOUNT_ID, archivedAt: null }),
      findByIdForUpdate: () =>
        Promise.resolve({ id: CREDENTIAL_ID, accountId: ACCOUNT_ID, archivedAt: null }),
    },
    totps: {
      find: () =>
        Promise.resolve({
          credentialId: CREDENTIAL_ID,
          secretVersion: 1,
          status: 'verified',
          algorithm: 'SHA1',
          digits: 6,
          periodSeconds: 30,
          registeredBy: ACTOR_ID,
          registeredAt: NOW,
          verifiedAt: NOW,
          retiredAt: null,
          exposedAt: null,
        }),
      lockCodesOf: () => Promise.resolve(),
    },
    cipher: { decrypt: () => Promise.resolve(ok(new Uint8Array())) } as unknown as SecretCipher,
    generator: { codeAt: generatorCodeAt },
    codes,
    audit: { record: auditRecord },
    auditCounter: { count: () => Promise.resolve(0) },
    ids: { next: () => 'id' },
    clock: { now: () => now },
    confirmAttempts: new InMemoryTotpConfirmAttemptStore(),
    rotationTasks: { completeOpenTasks: () => Promise.resolve(0) },
  } as unknown as ManageTotpDeps;
  return { useCase: new ManageTotp(deps), auditRecord, generatorCodeAt };
}

describe('ManageTotp.issueCode con un origen de códigos', () => {
  it('entrega el código que da el origen y deja el evento de éxito', async () => {
    const codeAt = vi.fn(() => Promise.resolve(ok('123456')));
    const { useCase, auditRecord } = build({ codeAt });

    const result = await useCase.issueCode(CREDENTIAL_ID);

    expect(result).toEqual({ ok: true, value: { code: '123456', expiresIn: 20 } });
    expect(codeAt).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      credentialId: CREDENTIAL_ID,
      at: NOW,
    });
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'credential.totp_code_issued', outcome: 'success' }),
    );
  });

  it('cerca del fin del paso pide también el siguiente código, para el instante que viene', async () => {
    const codeAt = vi.fn().mockResolvedValueOnce(ok('111111')).mockResolvedValueOnce(ok('222222'));
    const { useCase } = build({ codeAt }, NEAR_END_OF_STEP);

    const result = await useCase.issueCode(CREDENTIAL_ID);

    expect(result).toEqual({
      ok: true,
      value: { code: '111111', expiresIn: 3, nextCode: '222222' },
    });
    expect(codeAt).toHaveBeenLastCalledWith(
      expect.objectContaining({ at: new Date('2026-03-04T16:00:30.000Z') }),
    );
  });

  // SENSIBLE (revisión humana): sin generador no hay código, y la API no lo genera por su cuenta.
  it('con el generador caído falla cerrada, deja un evento de fallo y no genera el código ella', async () => {
    const { useCase, auditRecord, generatorCodeAt } = build({
      codeAt: () => Promise.resolve(err(UNAVAILABLE)),
    });

    const result = await useCase.issueCode(CREDENTIAL_ID);

    expect(result).toEqual({ ok: false, error: UNAVAILABLE });
    expect(generatorCodeAt).not.toHaveBeenCalled();
    expect(auditRecord).toHaveBeenCalledTimes(1);
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'credential.totp_code_issued',
        outcome: 'failure',
        reasonCode: 'CREDENTIAL.TOTP_GENERATOR_UNAVAILABLE',
      }),
    );
  });

  it('si falla al pedir el código siguiente tampoco entrega el primero', async () => {
    const codeAt = vi
      .fn()
      .mockResolvedValueOnce(ok('111111'))
      .mockResolvedValueOnce(err(UNAVAILABLE));
    const { useCase } = build({ codeAt }, NEAR_END_OF_STEP);

    const result = await useCase.issueCode(CREDENTIAL_ID);

    expect(result.ok).toBe(false);
  });

  it('otro error del origen (por ejemplo, la credencial desapareció) se devuelve sin evento de fallo', async () => {
    const notFound = new DomainError('NOT_FOUND', 'Credential not found');
    const { useCase, auditRecord } = build({ codeAt: () => Promise.resolve(err(notFound)) });

    const result = await useCase.issueCode(CREDENTIAL_ID);

    expect(result).toEqual({ ok: false, error: notFound });
    expect(auditRecord).not.toHaveBeenCalled();
  });
});
