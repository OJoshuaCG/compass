/**
 * SENSIBLE (ruta protegida: revelación y generación de secretos). Esta prueba la debe revisar una persona.
 * El caso de uso que descifra la semilla para emitir códigos (COD-4): devuelve solo el código, usa el contexto
 * autenticado correcto y no deja el texto descifrado en memoria.
 */
import { describe, expect, it, vi } from 'vitest';

import { DomainError, asOrganizationId, err, ok } from '../../../shared/kernel/index.js';
import type { SecretCipher } from '../../crypto/index.js';
import { OtplibTotpGenerator } from '../infrastructure/otplib-totp-generator.js';
import { GenerateTotpCode } from './generate-totp-code.js';

const ORGANIZATION_ID = asOrganizationId('0198dddd-0000-7000-8000-000000000001');
const CREDENTIAL_ID = '0198bbbb-0000-7000-8000-000000000001';
const SECRET_BASE32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const OTPAUTH_URI = `otpauth://totp/Brand:ada@brand.example?secret=${SECRET_BASE32}&issuer=Brand`;
const AT = new Date('2026-03-04T16:00:00.000Z');
const STORED = {
  version: 3,
  ciphertext: new Uint8Array([1]),
  nonce: new Uint8Array([2]),
  dekVersion: 7,
};
const generator = new OtplibTotpGenerator();
const EXPECTED_CODE = generator.codeAt(
  SECRET_BASE32,
  { algorithm: 'SHA1', digits: 6, periodSeconds: 30 },
  AT,
);

function build(options: { stored?: typeof STORED | null; decrypt?: () => unknown } = {}) {
  const plaintext = new TextEncoder().encode(OTPAUTH_URI);
  const decrypt = vi.fn(options.decrypt ?? (() => Promise.resolve(ok(plaintext))));
  const useCase = new GenerateTotpCode({
    secrets: {
      currentTotpSecret: () =>
        Promise.resolve(options.stored === undefined ? STORED : options.stored),
    },
    cipher: { decrypt } as unknown as SecretCipher,
    generator,
  });
  return { useCase, decrypt, plaintext };
}

describe('GenerateTotpCode', () => {
  it('devuelve el código vigente y nada más', async () => {
    const { useCase } = build();

    const result = await useCase.codeAt({
      organizationId: ORGANIZATION_ID,
      credentialId: CREDENTIAL_ID,
      at: AT,
    });

    expect(result).toEqual({ ok: true, value: EXPECTED_CODE });
    expect(JSON.stringify(result)).not.toContain(SECRET_BASE32);
  });

  // SENSIBLE (revisión humana): el contexto es parte del cifrado autenticado; si cambiara, el descifrado fallaría
  // en producción aunque aquí todo estuviera en verde.
  it('descifra con la organización, la credencial, el campo y la versión del secreto vigente', async () => {
    const { useCase, decrypt } = build();

    await useCase.codeAt({ organizationId: ORGANIZATION_ID, credentialId: CREDENTIAL_ID, at: AT });

    expect(decrypt).toHaveBeenCalledWith(
      {
        organizationId: ORGANIZATION_ID,
        resourceId: CREDENTIAL_ID,
        field: 'totp_uri',
        version: STORED.version,
      },
      { ciphertext: STORED.ciphertext, nonce: STORED.nonce, dekVersion: STORED.dekVersion },
    );
  });

  it('borra de memoria el texto descifrado', async () => {
    const { useCase, plaintext } = build();

    await useCase.codeAt({ organizationId: ORGANIZATION_ID, credentialId: CREDENTIAL_ID, at: AT });

    expect([...plaintext].every((byte) => byte === 0)).toBe(true);
  });

  it('sin secreto vigente responde NOT_FOUND sin intentar descifrar', async () => {
    const { useCase, decrypt } = build({ stored: null });

    const result = await useCase.codeAt({
      organizationId: ORGANIZATION_ID,
      credentialId: CREDENTIAL_ID,
      at: AT,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NOT_FOUND');
    expect(decrypt).not.toHaveBeenCalled();
  });

  it('si el descifrado falla devuelve ese error y no genera ningún código', async () => {
    const failure = new DomainError('CRYPTO.KMS_UNAVAILABLE', 'KMS down');
    const { useCase } = build({ decrypt: () => Promise.resolve(err(failure)) });

    const result = await useCase.codeAt({
      organizationId: ORGANIZATION_ID,
      credentialId: CREDENTIAL_ID,
      at: AT,
    });

    expect(result).toEqual({ ok: false, error: failure });
  });
});
