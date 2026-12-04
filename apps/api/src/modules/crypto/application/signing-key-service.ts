/**
 * Invariantes de seguridad
 * - La clave privada solo existe en claro dentro de esta clase y del proveedor OIDC; en reposo va
 *   siempre cifrada por `PlatformEnvelope`, con el `kid` y el algoritmo como contexto (AAD).
 * - Rotación en dos pasos (ADR 0052): primero `rotate()` publica la clave nueva; la más antigua
 *   sigue firmando hasta que `retire()` la quita. Así los clientes alcanzan a leer el JWKS nuevo.
 * - Nunca se registra ni se devuelve una clave privada en un error.
 */
import { DomainError } from '../../../shared/kernel/index.js';
import type { PlatformEnvelope } from './platform-envelope.js';
import type {
  Jwk,
  SigningAlgorithm,
  SigningKeyGenerator,
  SigningKeyStore,
  StoredSigningKey,
} from './ports/signing-keys.js';

/** Actor de la clave inicial que crea el arranque de la API cuando todavía no hay ninguna (`ensureActiveKey`). */
export const API_PROCESS_AUDIT_ACTOR = 'system:api-process';

/** Actor de las acciones del comando de operación: el usuario del sistema operativo de quien lo ejecuta. */
export const operatorAuditActor = (osUsername: string): string => {
  // Sin usuario el actor quedaría como `os:` y la auditoría no nombraría a nadie.
  if (osUsername.trim() === '') {
    throw new Error('The operating system user name for the audit actor is empty');
  }
  return `os:${osUsername}`;
};

const DEFAULT_ALGORITHM: SigningAlgorithm = 'ES256';
const PRIVATE_KEY_PURPOSE_PREFIX = 'oidc-signing-key';

export interface SigningKeySet {
  /** JWK privadas con `kid`, `alg` y `use`, en el formato que espera `oidc-provider` (`jwks.keys`). */
  readonly privateJwks: readonly Jwk[];
  /** Solo la parte pública: lo que se publica en `/jwks`. */
  readonly publicJwks: readonly Jwk[];
}

export interface SigningKeySummary {
  readonly kid: string;
  readonly algorithm: SigningAlgorithm;
}

export interface SigningKeyServiceDeps {
  readonly store: SigningKeyStore;
  readonly generator: SigningKeyGenerator;
  readonly envelope: PlatformEnvelope;
  /**
   * Quién hace los cambios, para la auditoría de plataforma: `os:<usuario>` en el comando de operación y
   * `system:api-process` en el arranque de la API. No puede ir vacío.
   */
  readonly actor: string;
}

/** El contexto de cifrado se ata al `kid` y al algoritmo: un sobre copiado a otra fila no abre. */
const purposeFor = (kid: string, algorithm: SigningAlgorithm): string =>
  `${PRIVATE_KEY_PURPOSE_PREFIX}|${kid}|${algorithm}`;

export class SigningKeyService {
  constructor(private readonly deps: SigningKeyServiceDeps) {
    // Falla al construir y no al rotar: sin actor la base de datos rechazaría el cambio de todos modos,
    // pero un error al arrancar se ve de inmediato y uno a mitad de una rotación no.
    if (deps.actor.trim() === '') {
      throw new Error('SigningKeyService requires a non-empty audit actor');
    }
  }

  /**
   * Crea la primera clave si todavía no hay ninguna activa. Idempotente. Usa `addInitial`: la API no puede
   * escribir con otro actor que `system:api-process` (migración 0055).
   */
  async ensureActiveKey(): Promise<void> {
    const active = await this.deps.store.listActive();
    if (active.length === 0) {
      await this.createKey(DEFAULT_ALGORITHM, (stored) => this.deps.store.addInitial(stored));
    }
  }

  /** Genera y guarda una clave nueva, sin retirar las existentes. Devuelve su `kid`. */
  async rotate(algorithm: SigningAlgorithm = DEFAULT_ALGORITHM): Promise<string> {
    return this.createKey(algorithm, (stored) => this.deps.store.add(stored, this.deps.actor));
  }

  /**
   * Retira una clave. Se niega a retirar la última activa: el emisor se quedaría sin poder firmar. Las dos
   * negaciones (última clave; clave inexistente o ya retirada) quedan en la auditoría de plataforma.
   */
  async retire(kid: string): Promise<boolean> {
    const active = await this.deps.store.listActive();
    const isActive = active.some((key) => key.kid === kid);
    if (isActive && active.length === 1) {
      await this.deps.store.recordRetireDenied(kid, 'last_active_key', this.deps.actor);
      throw new DomainError(
        'CRYPTO.LAST_SIGNING_KEY',
        'The last active signing key cannot be retired',
      );
    }
    const wasRetired = await this.deps.store.retire(kid, this.deps.actor);
    if (!wasRetired) {
      await this.deps.store.recordRetireDenied(kid, 'not_active_or_unknown', this.deps.actor);
    }
    return wasRetired;
  }

  /**
   * Lista las claves activas con solo su `kid` y algoritmo, de la más antigua a la más nueva.
   * No abre ningún sobre ni devuelve la JWK pública: sirve para la consola de operación.
   */
  async listActiveKeys(): Promise<readonly SigningKeySummary[]> {
    const active = await this.deps.store.listActive();
    return active.map((key) => ({ kid: key.kid, algorithm: key.algorithm }));
  }

  async loadKeySet(): Promise<SigningKeySet> {
    const active = await this.deps.store.listActive();
    const privateJwks: Jwk[] = [];
    const publicJwks: Jwk[] = [];
    for (const key of active) {
      privateJwks.push(await this.openPrivateJwk(key));
      publicJwks.push(key.publicJwk);
    }
    return { privateJwks, publicJwks };
  }

  private async createKey(
    algorithm: SigningAlgorithm,
    persist: (key: StoredSigningKey) => Promise<void>,
  ): Promise<string> {
    const generated = this.deps.generator.generate(algorithm);
    const serialized = new TextEncoder().encode(JSON.stringify(generated.privateJwk));
    try {
      const privateJwkCiphertext = await this.deps.envelope.seal(
        purposeFor(generated.kid, generated.algorithm),
        serialized,
      );
      await persist({
        kid: generated.kid,
        algorithm: generated.algorithm,
        publicJwk: generated.publicJwk,
        privateJwkCiphertext,
      });
    } finally {
      serialized.fill(0);
    }
    return generated.kid;
  }

  private async openPrivateJwk(key: StoredSigningKey): Promise<Jwk> {
    const plaintext = await this.deps.envelope.open(
      purposeFor(key.kid, key.algorithm),
      key.privateJwkCiphertext,
    );
    try {
      return JSON.parse(new TextDecoder().decode(plaintext)) as Jwk;
    } finally {
      plaintext.fill(0);
    }
  }
}
