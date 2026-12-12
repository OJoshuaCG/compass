/**
 * Regeneración de la contraseña inicial de una Raíz que nunca completó su alta (COD-22). Comando de
 * operaciones: se ejecuta con una conexión de administración y nunca desde la API.
 *
 * Por qué existe: el alta imprime la contraseña inicial una sola vez. Si se perdió antes de que la Raíz
 * entrara, no había forma de emitir otra sin convocar a los dos custodios (`recover-root`), que aquí no
 * sirve porque la Raíz todavía no tiene nada que recuperar.
 *
 * Invariantes de seguridad
 * - Solo actúa sobre una Raíz que NUNCA completó su alta: estado `invited` y sin ningún factor registrado
 *   (ni TOTP ni passkey, vigente o revocado). Una Raíz que ya entró, o que `recover-root` dejó en
 *   `invited` con sus factores revocados, se rechaza: esa recuperación exige el control dual de los
 *   custodios y este comando no puede saltárselo.
 * - Un rechazo no distingue por qué se rechazó (el mismo mensaje para «sin Raíz» y «Raíz no elegible») y queda
 *   auditado como negación.
 * - Las sesiones abiertas de la Raíz se cierran con el cambio (lo hace el almacén).
 * - La contraseña nueva solo existe en memoria y en la salida del comando; a la base y a la auditoría
 *   llega únicamente su hash (la auditoría, ni eso).
 * - El cambio y su auditoría son atómicos (lo garantiza el almacén).
 */
import { personalTokens } from '../../identity/index.js';
import type { PasswordHasher, PasswordStrength } from '../../identity/index.js';
import { generateInitialPassword } from './initial-password.js';
import type { RootIdentity } from './recover-root.js';

export const ROOT_PASSWORD_REGENERATION_REJECTED = 'ROOT_PASSWORD_REGENERATION_REJECTED';

export class RootPasswordRegenerationRejectedError extends Error {
  readonly code = ROOT_PASSWORD_REGENERATION_REJECTED;

  constructor() {
    // Mensaje único a propósito: ver el invariante sobre no revelar por qué se rechazó. El runbook explica los casos.
    super(
      'The regeneration was rejected: the organization or its Root are not valid for this command.',
    );
    this.name = 'RootPasswordRegenerationRejectedError';
  }
}

export interface RootPasswordRegenerationPlan {
  readonly root: RootIdentity;
  readonly newPasswordHash: string;
  readonly regeneratedAt: Date;
}

export interface RootPasswordRegenerationStore {
  /** La Raíz de la organización, o `null` si la organización no existe o no tiene exactamente una Raíz. */
  findRoot(organizationSlug: string): Promise<RootIdentity | null>;
  /**
   * Comprueba DENTRO de la transacción, con la fila bloqueada, que la Raíz nunca completó su alta y aplica
   * el cambio con su auditoría. Devuelve `false` sin cambiar nada si ya no cumple.
   */
  regenerate(plan: RootPasswordRegenerationPlan): Promise<boolean>;
  /** Deja en la auditoría (`denied`) un intento rechazado sobre una Raíz existente. */
  recordRejection(root: RootIdentity): Promise<void>;
}

export interface RootPasswordRegenerationResult {
  readonly organizationId: string;
  readonly rootUserId: string;
  readonly rootEmail: string;
  /** Contraseña de un solo uso: se entrega por un canal seguro y se cambia al entrar. */
  readonly initialPassword: string;
}

export class RegenerateRootPassword {
  constructor(
    private readonly deps: {
      readonly store: RootPasswordRegenerationStore;
      readonly hasher: PasswordHasher;
      readonly strength: PasswordStrength;
      readonly randomBytes: (length: number) => Uint8Array;
      readonly now: () => Date;
    },
  ) {}

  async execute(input: {
    readonly organizationSlug: string;
  }): Promise<RootPasswordRegenerationResult> {
    const { store, hasher, strength, randomBytes, now } = this.deps;
    const root = await store.findRoot(input.organizationSlug);
    // Sin Raíz no hay organización a la que atribuir el intento, así que este rechazo no se audita.
    if (root === null) throw new RootPasswordRegenerationRejectedError();

    const initialPassword = generateInitialPassword(
      { strength, randomBytes },
      personalTokens(root.email, root.displayName),
    );
    const isRegenerated = await store.regenerate({
      root,
      newPasswordHash: await hasher.hash(initialPassword),
      regeneratedAt: now(),
    });
    if (!isRegenerated) {
      await this.auditRejection(root);
      throw new RootPasswordRegenerationRejectedError();
    }

    return {
      organizationId: root.organizationId,
      rootUserId: root.rootUserId,
      rootEmail: root.email,
      initialPassword,
    };
  }

  // Un fallo al auditar no debe cambiar lo que ve quien opera: el rechazo sigue siendo el mismo.
  private async auditRejection(root: RootIdentity): Promise<void> {
    try {
      await this.deps.store.recordRejection(root);
    } catch {
      // Sin rastro adicional posible: la base de datos no respondió y el intento ya se rechazó.
    }
  }
}
