/**
 * Invariantes de seguridad
 * - Lo usa el proceso generador de códigos con el rol `iam_totp_generator` (migración 0051): solo tiene `select` de
 *   las columnas que aquí se piden y una política restrictiva que le deja ver únicamente la versión vigente del
 *   campo `totp_uri`. Por eso la consulta pide solo esas columnas y nunca `select *`.
 * - Siempre dentro de una transacción con `app.org_id` fijado (RLS): sin organización devuelve cero filas.
 */
import type { TransactionProvider } from '../../organization/index.js';
import type { EncryptedTotpSecret, TotpSecretReader } from '../application/generate-totp-code.js';
import { TOTP_SECRET_FIELD } from '../domain/totp-secret-field.js';

interface TotpSecretRow {
  version: number;
  ciphertext: Buffer;
  nonce: Buffer;
  dek_version: number;
}

export class PgTotpSecretReader implements TotpSecretReader {
  constructor(private readonly transactions: TransactionProvider) {}

  async currentTotpSecret(credentialId: string): Promise<EncryptedTotpSecret | null> {
    const result = await this.transactions.current().query<TotpSecretRow>(
      `select version, ciphertext, nonce, dek_version
         from credential_secrets
        where credential_id = $1 and field = $2 and is_current`,
      [credentialId, TOTP_SECRET_FIELD],
    );
    const row = result.rows[0];
    if (row === undefined) return null;
    return {
      version: row.version,
      ciphertext: new Uint8Array(row.ciphertext),
      nonce: new Uint8Array(row.nonce),
      dekVersion: row.dek_version,
    };
  }
}
