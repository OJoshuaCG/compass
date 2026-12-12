/**
 * Genera el código TOTP vigente de una credencial a partir de su secreto cifrado (COD-4, ADR 0053).
 *
 * Es el único lugar que descifra la semilla para EMITIR códigos. Lo usa la propia API
 * (`TOTP_GENERATOR_MODE=in-process`, el modo por defecto también en producción desde el ADR 0054) y,
 * si se elige `remote`, el generador aparte (`main.totp-generator.ts`, con su rol de solo lectura).
 *
 * Invariantes de seguridad
 * - No decide permisos ni audita: quien lo llama ya autorizó y audita (la API, dentro de su transacción).
 * - Devuelve solo el código. Nunca devuelve ni registra la semilla ni el URI.
 * - El texto descifrado se borra de memoria en cuanto se leyó.
 */
import { DomainError, err, ok } from '../../../shared/kernel/index.js';
import type { OrganizationId, Result } from '../../../shared/kernel/index.js';
import type { SecretCipher } from '../../crypto/index.js';
import { parseOtpauthUri } from '../domain/otpauth-uri.js';
import { TOTP_SECRET_FIELD } from '../domain/totp-secret-field.js';
import type { TotpCodeSource } from './ports/totp-code-source.js';
import type { TotpGenerator } from './ports/totp-generator.js';

/** La versión vigente del secreto cifrado del segundo factor: lo único que hace falta para descifrarla. */
export interface EncryptedTotpSecret {
  readonly version: number;
  readonly ciphertext: Uint8Array;
  readonly nonce: Uint8Array;
  readonly dekVersion: number;
}

/** Lo único que este caso de uso necesita leer. */
export interface TotpSecretReader {
  currentTotpSecret(credentialId: string): Promise<EncryptedTotpSecret | null>;
}

const textDecoder = new TextDecoder();

export class GenerateTotpCode implements TotpCodeSource {
  constructor(
    private readonly deps: {
      readonly secrets: TotpSecretReader;
      readonly cipher: SecretCipher;
      readonly generator: TotpGenerator;
    },
  ) {}

  async codeAt(input: {
    readonly organizationId: OrganizationId;
    readonly credentialId: string;
    readonly at: Date;
  }): Promise<Result<string, DomainError>> {
    const { secrets, cipher, generator } = this.deps;
    const secret = await secrets.currentTotpSecret(input.credentialId);
    if (secret === null) return err(new DomainError('NOT_FOUND', 'Credential not found'));
    const opened = await cipher.decrypt(
      {
        organizationId: input.organizationId,
        resourceId: input.credentialId,
        field: TOTP_SECRET_FIELD,
        version: secret.version,
      },
      { ciphertext: secret.ciphertext, nonce: secret.nonce, dekVersion: secret.dekVersion },
    );
    if (!opened.ok) return err(opened.error);
    let uri: string;
    try {
      uri = textDecoder.decode(opened.value);
    } finally {
      opened.value.fill(0);
    }
    const parsed = parseOtpauthUri(uri);
    // Lo guardado ya pasó la validación al registrarlo: si ya no la pasa, el dato está dañado.
    if (!parsed.ok) throw new Error('The stored second factor could not be read');
    return ok(generator.codeAt(parsed.value.secretBase32, parsed.value, input.at));
  }
}
