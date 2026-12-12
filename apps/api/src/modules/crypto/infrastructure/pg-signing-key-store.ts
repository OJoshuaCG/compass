/**
 * Invariantes de seguridad
 * - `oidc_signing_keys` y `platform_audit_events` no se tocan directamente (`iam_app` no tiene `GRANT`): solo
 *   por las funciones `auth.*` (migraciones 0045 y 0047), que fijan el esquema y limitan lo que se puede hacer.
 * - Solo se maneja el sobre cifrado; la clave privada en claro nunca llega a este archivo.
 */
import type { Pool } from 'pg';

import { DomainError } from '../../../shared/kernel/index.js';
import type {
  Jwk,
  RetireDenialReason,
  SigningAlgorithm,
  SigningKeyStore,
  StoredSigningKey,
} from '../application/ports/signing-keys.js';

interface SigningKeyRow {
  readonly kid: string;
  readonly alg: SigningAlgorithm;
  readonly public_jwk: Jwk;
  readonly private_jwk_ciphertext: Buffer;
}

/**
 * Lo único que el almacén necesita de la base: ejecutar una sentencia. Las claves de firma no pertenecen a
 * ninguna organización, así que se usa el pool directamente (sin transacción con `app.org_id`); cada
 * operación es una sola función `auth.*`, atómica por sí misma.
 */
export type SigningKeyDatabase = Pick<Pool, 'query'>;

/** SQLSTATE 55000 que la función `auth.retire_oidc_signing_key` levanta al intentar retirar la última clave. */
const OBJECT_NOT_IN_PREREQUISITE_STATE = '55000';

export class PgSigningKeyStore implements SigningKeyStore {
  constructor(private readonly database: SigningKeyDatabase) {}

  async listActive(): Promise<readonly StoredSigningKey[]> {
    const { rows } = await this.database.query<SigningKeyRow>(
      'select kid, alg, public_jwk, private_jwk_ciphertext from auth.list_oidc_signing_keys()',
    );
    return rows.map((row) => ({
      kid: row.kid,
      algorithm: row.alg,
      publicJwk: row.public_jwk,
      privateJwkCiphertext: new Uint8Array(row.private_jwk_ciphertext),
    }));
  }

  // La función escribe la clave y su fila de `platform_audit_events` en una sola sentencia (migración 0047).
  async add(key: StoredSigningKey, actor: string): Promise<void> {
    await this.database.query('select auth.add_oidc_signing_key($1, $2, $3::jsonb, $4, $5)', [
      key.kid,
      key.algorithm,
      JSON.stringify(key.publicJwk),
      Buffer.from(key.privateJwkCiphertext),
      actor,
    ]);
  }

  // Migración 0055: el actor queda fijo en la base; la API no puede nombrar a otro.
  async addInitial(key: StoredSigningKey): Promise<void> {
    await this.database.query('select auth.add_initial_oidc_signing_key($1, $2, $3::jsonb, $4)', [
      key.kid,
      key.algorithm,
      JSON.stringify(key.publicJwk),
      Buffer.from(key.privateJwkCiphertext),
    ]);
  }

  async recordRetireDenied(kid: string, reason: RetireDenialReason, actor: string): Promise<void> {
    await this.database.query('select auth.record_oidc_signing_key_denial($1, $2, $3)', [
      kid,
      reason,
      actor,
    ]);
  }

  /**
   * La base se niega a retirar la última clave activa con este SQLSTATE (migración 0049): es la defensa que sí
   * aguanta dos retiros simultáneos, porque la comprobación del servicio lee sin bloquear.
   */
  async retire(kid: string, actor: string): Promise<boolean> {
    try {
      const { rows } = await this.database.query<{ retired: boolean }>(
        'select auth.retire_oidc_signing_key($1, $2) as retired',
        [kid, actor],
      );
      return rows[0]?.retired === true;
    } catch (error) {
      if ((error as { code?: string }).code === OBJECT_NOT_IN_PREREQUISITE_STATE) {
        // La función revirtió su transacción: la negación se audita en una sentencia aparte.
        await this.recordRetireDenied(kid, 'last_active_key', actor);
        throw new DomainError(
          'CRYPTO.LAST_SIGNING_KEY',
          'The last active signing key cannot be retired',
        );
      }
      throw error;
    }
  }
}
