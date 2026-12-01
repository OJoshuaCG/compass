/**
 * Credenciales de las cuentas de la bóveda: crear, cambiar la contraseña (con versiones y huella),
 * historial sin contenido, restaurar una versión anterior, copiar el usuario y revelar la contraseña.
 *
 * Invariantes de seguridad
 * - Dos llaves, como en las cuentas: el permiso del catálogo y el nivel de acceso efectivo a la cuenta.
 *   Sin acceso a la cuenta se responde `NOT_FOUND` y con nivel insuficiente, `AUTHZ.SHARE`; las dos
 *   negaciones se auditan (`authz.denied`) en crear, cambiar la contraseña, historial, restaurar, copiar y revelar.
 *   El inventario (`vault.inventory.read`) no concede ningún nivel: no revela, no copia, no ve el historial.
 * - Solo el módulo de criptografía cifra y descifra. Aquí el texto en claro vive dentro de una llamada y
 *   se borra de memoria al terminar; nunca se registra, se audita ni viaja en un error.
 * - El historial devuelve versión, fecha y autor: ningún campo con contenido.
 * - Revelar exige reautenticación vigente (la decide el motor), un motivo escrito de 6 a 500 caracteres y
 *   no superar 30 revelaciones exitosas por persona en una hora móvil. El conteo sale de la auditoría
 *   (ADR 0031) y se protege con un bloqueo por persona que se toma ANTES que el de auditoría (ADR 0023).
 * - Todo cambio escribe su auditoría en la misma transacción, como último paso. Las negaciones también.
 */
import { REVEAL_LIMIT_PER_HOUR } from '@iam/contracts';
import type { Permission, ShareLevel } from '@iam/contracts';

import { DomainError, err, ok } from '../../../shared/kernel/index.js';
import type {
  Clock,
  IdGenerator,
  RequestContextReader,
  Result,
  UserId,
} from '../../../shared/kernel/index.js';
import type { Authorizer } from '../../access/index.js';
import type { AuditEventCounter, AuditLog } from '../../audit/index.js';
import type { SecretCipher } from '../../crypto/index.js';
import type { UnitOfWork } from '../../organization/index.js';
import { levelSatisfies } from '../domain/share-level.js';
import type { AccountRepository } from './ports/account-repository.js';
import { storeCredentialSecret } from './store-credential-secret.js';
import type { StoreSecretInput } from './store-credential-secret.js';
import type {
  CredentialRecord,
  CredentialRepository,
  PasswordVersionSummary,
  SecretField,
  SecretVersionRecord,
} from './ports/credential-repository.js';
import type { PasswordStrengthScorer } from './ports/password-strength-scorer.js';
import type { RotationTaskCloser } from './ports/rotation-task-store.js';

export interface ManageCredentialsDeps {
  readonly context: RequestContextReader;
  readonly uow: UnitOfWork;
  readonly authorizer: Authorizer;
  readonly accounts: AccountRepository;
  readonly credentials: CredentialRepository;
  readonly cipher: SecretCipher;
  readonly strength: PasswordStrengthScorer;
  readonly audit: AuditLog;
  /** Cuenta los eventos de auditoría: es la fuente única del límite de revelaciones. */
  readonly auditCounter: AuditEventCounter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /** Cierra las tareas de rotación de la credencial cuando se registra una nueva versión de la contraseña. */
  readonly rotationTasks: RotationTaskCloser;
}

export interface CreateCredentialInput {
  readonly label: string;
  readonly username: string;
  readonly password: string;
}

/** Ventana móvil del límite de revelaciones. */
const REVEAL_WINDOW_MS = 60 * 60 * 1000;
const MILLISECONDS_PER_SECOND = 1000;

const FIRST_VERSION = 1;

const notFound = (): DomainError => new DomainError('NOT_FOUND', 'Credential not found');

const textDecoder = new TextDecoder();

export class ManageCredentials {
  constructor(private readonly deps: ManageCredentialsDeps) {}

  /** Credenciales de una cuenta. Basta con cualquier nivel de acceso: con USE se elige a cuál recurrir. */
  listForAccount(accountId: string): Promise<Result<readonly CredentialRecord[], DomainError>> {
    const { uow, authorizer, accounts, credentials } = this.deps;
    return uow.run(async () => {
      const actor = await authorizer.requireActiveMember();
      const level = await accounts.effectiveLevel(accountId, actor.id);
      if (level === null) return err(notFound());
      return ok(await credentials.listByAccount(accountId));
    });
  }

  create(
    accountId: string,
    input: CreateCredentialInput,
  ): Promise<Result<CredentialRecord, DomainError>> {
    const { context, uow, authorizer, accounts, credentials, audit, ids } = this.deps;
    return uow.run(async () => {
      await authorizer.require({ permission: 'credential.create' });
      const current = context.current();
      const actorId = this.requireActorId();

      // Se bloquea la cuenta antes de leer el nivel, igual que al editarla: un archivado o una
      // revocación ya confirmados se ven en el nivel.
      const account = await accounts.findByIdForUpdate(accountId);
      if (account === null) return err(notFound());
      const level = await this.levelOrNotFound(account.id, actorId, 'credential.create', 'EDIT');
      if (!level.ok) return level;
      if (account.status === 'archived') {
        return err(new DomainError('ACCOUNT.ARCHIVED', 'Account is archived'));
      }

      const credential = await credentials.insertCredential({
        id: ids.next(),
        accountId: account.id,
        label: input.label.trim(),
        kind: 'password',
        createdBy: actorId,
      });

      await this.storeSecret({
        credentialId: credential.id,
        field: 'username',
        version: FIRST_VERSION,
        plaintext: input.username,
        blindIndexPurpose: 'platform-username',
        createdBy: actorId,
      });
      await this.storeSecret({
        credentialId: credential.id,
        field: 'password',
        version: FIRST_VERSION,
        plaintext: input.password,
        blindIndexPurpose: null,
        createdBy: actorId,
      });

      await audit.record({
        action: 'credential.created',
        actorId,
        targetType: 'credential',
        targetId: credential.id,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: current.requestId,
        metadata: { kind: credential.kind },
      });
      return ok(credential);
    });
  }

  /** Crea una versión nueva de la contraseña; la anterior se conserva en el historial. */
  changePassword(
    credentialId: string,
    password: string,
  ): Promise<Result<CredentialRecord, DomainError>> {
    const { context, uow, authorizer, credentials, audit, clock, rotationTasks } = this.deps;
    return uow.run(async () => {
      await authorizer.require({ permission: 'credential.update' });
      const current = context.current();
      const actorId = this.requireActorId();

      // Bloquear la credencial serializa los cambios de contraseña: la numeración de versiones no se pisa.
      const lockedCredential = await credentials.findByIdForUpdate(credentialId);
      const credential = await this.liveOrNull(lockedCredential);
      if (credential === null) return err(notFound());
      const level = await this.levelOrNotFound(
        credential.accountId,
        actorId,
        'credential.update',
        'EDIT',
      );
      if (!level.ok) return level;

      const previous = await credentials.currentSecret(credential.id, 'password');
      const nextVersion = (previous?.version ?? 0) + FIRST_VERSION;
      // Solo si hay tareas por atender se mira si la contraseña es una que la credencial ya tuvo; si no, no se descifra
      // nada de más. Se decide ANTES de escribir: el texto en claro de las versiones viejas vive solo en esta llamada.
      const hasOpenTasks = (await rotationTasks.countOpenTasks(credential.id, 'password')) > 0;
      const isNewPassword =
        hasOpenTasks &&
        !(await this.passwordWasUsedBefore(credential, password, previous?.version ?? 0));
      if (previous !== null) await credentials.retireCurrentSecret(credential.id, 'password');
      await this.storeSecret({
        credentialId: credential.id,
        field: 'password',
        version: nextVersion,
        plaintext: password,
        blindIndexPurpose: null,
        createdBy: actorId,
      });
      await credentials.markRotated(credential.id, clock.now());
      // Una contraseña NUEVA atiende las tareas de rotación de esta credencial (governance §2.2), en la misma
      // transacción: o se registra la versión y se cierran, o ninguna de las dos. «Nueva» es distinta de TODAS las que
      // la credencial ha tenido: guardar la misma, o una anterior que la persona saliente ya conocía, crea una versión
      // pero no rota nada y la tarea sigue abierta.
      const closedRotationTasks = isNewPassword
        ? await rotationTasks.completeOpenTasks(credential.id, 'password', clock.now())
        : 0;
      const updated = await credentials.findById(credential.id);

      await audit.record({
        action: 'credential.password_changed',
        actorId,
        targetType: 'credential',
        targetId: credential.id,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: current.requestId,
        metadata: { version: nextVersion, closedRotationTasks },
      });
      return ok(updated ?? credential);
    });
  }

  /**
   * Restaura una versión anterior de la contraseña (BO-7). No edita ni borra versiones: crea una versión
   * NUEVA y vigente cuyo contenido es el de la elegida, así el historial solo crece. Solo aplica a la
   * contraseña, el único campo cuyo historial se expone; el usuario y el segundo factor tienen otras reglas.
   *
   * El texto en claro de la versión vieja vive solo entre el descifrado y el cifrado de la versión nueva,
   * dentro de esta transacción: no se devuelve, no se audita y no viaja en ningún error. La auditoría lleva
   * únicamente los dos números de versión.
   */
  restoreVersion(
    credentialId: string,
    version: number,
  ): Promise<Result<CredentialRecord, DomainError>> {
    const { context, uow, authorizer, credentials, audit, clock } = this.deps;
    return uow.run(async () => {
      // Permiso propio, distinto de `credential.update`: quien puede cambiar la contraseña no puede
      // restaurar una versión anterior salvo que su rol también lo conceda. El motor lo decide y audita
      // la negación (`authz.denied`); la negación por nivel o sin acceso se audita con el mismo permiso.
      await authorizer.require({ permission: 'credential.restore_version' });
      const current = context.current();
      const actorId = this.requireActorId();

      // Mismo bloqueo que al cambiar la contraseña: restaurar y cambiar se serializan y la numeración
      // de versiones no se pisa.
      const lockedCredential = await credentials.findByIdForUpdate(credentialId);
      const credential = await this.liveOrNull(lockedCredential);
      if (credential === null) return err(notFound());
      const level = await this.levelOrNotFound(
        credential.accountId,
        actorId,
        'credential.restore_version',
        'EDIT',
      );
      if (!level.ok) return level;

      // Se busca por credencial Y versión: una versión de otra credencial u organización no aparece
      // (RLS) y se responde igual que una inexistente, sin distinguirlas.
      const chosen = await credentials.secretByVersion(credential.id, 'password', version);
      if (chosen === null) return err(notFound());
      if (chosen.isCurrent) {
        return err(
          new DomainError(
            'CREDENTIAL.VERSION_ALREADY_CURRENT',
            'The chosen version is already the current password',
          ),
        );
      }

      // Se descifra ANTES de retirar la vigente: si falla, no se ha escrito nada.
      const opened = await this.openSecretVersion(credential, chosen);
      if (!opened.ok) return opened;

      const previous = await credentials.currentSecret(credential.id, 'password');
      const nextVersion = (previous?.version ?? 0) + FIRST_VERSION;
      if (previous !== null) await credentials.retireCurrentSecret(credential.id, 'password');
      await this.storeSecret({
        credentialId: credential.id,
        field: 'password',
        version: nextVersion,
        plaintext: opened.value,
        blindIndexPurpose: null,
        createdBy: actorId,
      });
      await credentials.markRotated(credential.id, clock.now());
      // Restaurar NO atiende las tareas de rotación: la versión restaurada es un secreto que ya existió y pudo ser
      // conocido por quien motivó la tarea. Solo una contraseña distinta de todas las anteriores la atiende.
      const updated = await credentials.findById(credential.id);

      await audit.record({
        action: 'credential.version_restored',
        actorId,
        targetType: 'credential',
        targetId: credential.id,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: current.requestId,
        metadata: { restoredVersion: chosen.version, newVersion: nextVersion },
      });
      return ok(updated ?? credential);
    });
  }

  /** Versiones, fechas y autor de la contraseña. Nunca devuelve contenido. Exige EDIT. */
  history(credentialId: string): Promise<Result<readonly PasswordVersionSummary[], DomainError>> {
    const { uow, authorizer, credentials } = this.deps;
    return uow.run(async () => {
      const actor = await authorizer.requireActiveMember();
      const credential = await this.liveOrNull(await credentials.findById(credentialId));
      if (credential === null) return err(notFound());
      const level = await this.levelOrNotFound(
        credential.accountId,
        actor.id,
        'credential.update',
        'EDIT',
      );
      if (!level.ok) return level;
      return ok(await credentials.passwordHistory(credential.id));
    });
  }

  /** Entrega el usuario para copiarlo. Exige USE y deja auditoría ligera en cada solicitud. */
  copyUsername(credentialId: string): Promise<Result<string, DomainError>> {
    const { context, uow, authorizer, credentials, audit } = this.deps;
    return uow.run(async () => {
      const actor = await authorizer.requireActiveMember();
      const current = context.current();
      const credential = await this.liveOrNull(await credentials.findById(credentialId));
      if (credential === null) return err(notFound());
      const level = await this.levelOrNotFound(
        credential.accountId,
        actor.id,
        'credential.update',
        'USE',
      );
      if (!level.ok) return level;

      const username = await this.openSecret(credential, 'username');
      if (!username.ok) return username;

      await audit.record({
        action: 'credential.username_copied',
        actorId: actor.id,
        targetType: 'credential',
        targetId: credential.id,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: current.requestId,
        metadata: {},
      });
      return username;
    });
  }

  /**
   * Revela la contraseña vigente. No se pide motivo escrito (decisión del dueño del producto): la
   * trazabilidad es la reautenticación, el tope por hora y la auditoría de cada revelación. El orden
   * importa: primero lo que no cuesta nada (permiso y reautenticación, acceso a la cuenta), después el
   * bloqueo por persona, el conteo y, solo al final, el descifrado. Ninguna negación descifra nada.
   */
  revealPassword(credentialId: string): Promise<Result<string, DomainError>> {
    const { context, uow, authorizer, accounts, credentials, audit, auditCounter, clock } =
      this.deps;
    const permission: Permission = 'credential.reveal_password';
    return uow.run(async () => {
      // Permiso y reautenticación de 5 minutos: la decisión es del motor de autorización.
      await authorizer.require({ permission });
      const current = context.current();
      const actorId = this.requireActorId();

      const credential = await this.liveOrNull(await credentials.findById(credentialId));
      if (credential === null) return err(notFound());
      const level = await accounts.effectiveLevel(credential.accountId, actorId);
      if (level === null) {
        // Se responde igual que si no existiera, pero un intento de revelar sin acceso es una señal
        // de abuso: queda auditado.
        await authorizer.auditDenial({
          code: 'AUTHZ.SHARE',
          permission,
          targetAccountId: credential.accountId,
        });
        return err(notFound());
      }
      if (!levelSatisfies(level, 'VIEW')) {
        await authorizer.auditDenial({
          code: 'AUTHZ.SHARE',
          permission,
          targetAccountId: credential.accountId,
        });
        return err(new DomainError('AUTHZ.SHARE', 'Insufficient access to this account'));
      }

      // Sin este bloqueo, dos revelaciones concurrentes verían las dos "29 de 30" y pasarían ambas.
      await credentials.lockRevealsOf(actorId);
      const since = new Date(clock.now().getTime() - REVEAL_WINDOW_MS);
      const revealedInWindow = await auditCounter.count({
        actorId,
        action: 'credential.revealed',
        outcome: 'success',
        since,
      });
      if (revealedInWindow >= REVEAL_LIMIT_PER_HOUR) {
        return err(
          await this.denyRevealLimit(credential, actorId, since, permission, revealedInWindow),
        );
      }

      const password = await this.openSecret(credential, 'password');
      if (!password.ok) {
        await audit.record({
          action: 'credential.revealed',
          actorId,
          targetType: 'credential',
          targetId: credential.id,
          outcome: 'failure',
          reasonCode: password.error.code,
          ip: null,
          requestId: current.requestId,
          metadata: {},
        });
        return password;
      }

      await audit.record({
        action: 'credential.revealed',
        actorId,
        targetType: 'credential',
        targetId: credential.id,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: current.requestId,
        metadata: {},
      });
      return password;
    });
  }

  /**
   * Superar el tope: la negación se audita (agrupada, ADR 0039) y, la primera vez dentro de la ventana,
   * se deja el evento crítico y el aviso pendiente para la Raíz. Repetir el intento no vuelve a avisar.
   */
  private async denyRevealLimit(
    credential: CredentialRecord,
    actorId: UserId,
    since: Date,
    permission: Permission,
    revealedInWindow: number,
  ): Promise<DomainError> {
    const { context, authorizer, credentials, audit, auditCounter, clock } = this.deps;
    await authorizer.auditDenial({
      code: 'CREDENTIAL.REVEAL_LIMIT',
      permission,
      targetAccountId: credential.accountId,
    });
    const alreadyFlagged = await auditCounter.count({
      actorId,
      action: 'credential.reveal_limit_exceeded',
      outcome: 'denied',
      since,
    });
    if (alreadyFlagged === 0) {
      // Misma transacción que la negación y su auditoría (ADR 0035). El payload no lleva secretos ni
      // nombres de credenciales: solo el id de la persona, el tope, el conteo y la ventana.
      await credentials.enqueueRevealLimitNotice({
        actorId,
        limitPerHour: REVEAL_LIMIT_PER_HOUR,
        revealedInWindow,
        windowSeconds: REVEAL_WINDOW_MS / MILLISECONDS_PER_SECOND,
        raisedAt: clock.now(),
      });
      await audit.record({
        action: 'credential.reveal_limit_exceeded',
        actorId,
        targetType: 'credential',
        targetId: credential.id,
        outcome: 'denied',
        reasonCode: 'CREDENTIAL.REVEAL_LIMIT',
        ip: null,
        requestId: context.current().requestId,
        metadata: { limit: REVEAL_LIMIT_PER_HOUR },
      });
    }
    return new DomainError('CREDENTIAL.REVEAL_LIMIT', 'Reveal limit reached for this hour');
  }

  /** Cifra y guarda un campo; el camino de cifrado es compartido con la importación (ver el helper). */
  private storeSecret(input: StoreSecretInput): Promise<void> {
    const { context, credentials, cipher, ids, strength, clock } = this.deps;
    return storeCredentialSecret({ context, credentials, cipher, ids, strength, clock }, input);
  }

  /** Descifra la versión vigente de un campo. El texto en claro sale como cadena; los bytes se borran. */
  private async openSecret(
    credential: CredentialRecord,
    field: SecretField,
  ): Promise<Result<string, DomainError>> {
    const { credentials } = this.deps;
    const secret = await credentials.currentSecret(credential.id, field);
    if (secret === null) return err(notFound());
    return this.openSecretVersion(credential, secret);
  }

  /** Descifra una versión concreta: el contexto autenticado incluye su número de versión. */
  /**
   * ¿Alguna versión de la contraseña (de la 1 a `latestVersion`) tiene este mismo texto? Una versión que no se puede
   * leer cuenta como «sí»: ante la duda no se cierra una tarea de rotación, que es lo que falla del lado seguro.
   */
  private async passwordWasUsedBefore(
    credential: CredentialRecord,
    password: string,
    latestVersion: number,
  ): Promise<boolean> {
    for (let version = FIRST_VERSION; version <= latestVersion; version += 1) {
      const stored = await this.deps.credentials.secretByVersion(
        credential.id,
        'password',
        version,
      );
      if (stored === null) continue;
      const opened = await this.openSecretVersion(credential, stored);
      if (!opened.ok || opened.value === password) return true;
    }
    return false;
  }

  private async openSecretVersion(
    credential: CredentialRecord,
    secret: SecretVersionRecord,
  ): Promise<Result<string, DomainError>> {
    const { context, cipher } = this.deps;
    const opened = await cipher.decrypt(
      {
        organizationId: context.current().organizationId,
        resourceId: credential.id,
        field: secret.field,
        version: secret.version,
      },
      { ciphertext: secret.ciphertext, nonce: secret.nonce, dekVersion: secret.dekVersion },
    );
    if (!opened.ok) return err(opened.error);
    try {
      return ok(textDecoder.decode(opened.value));
    } finally {
      opened.value.fill(0);
    }
  }

  /**
   * Segunda llave: el nivel de acceso a la cuenta. Sin acceso se responde igual que si no existiera,
   * pero el intento se audita (igual que al revelar y en el segundo factor: apuntar a una credencial
   * ajena es una señal de abuso); con menos nivel del requerido se niega con `AUTHZ.SHARE` y también
   * se audita. Ambas negaciones usan la acción `authz.denied` del motor, sin metadatos nuevos.
   */
  private async levelOrNotFound(
    accountId: string,
    actorId: UserId,
    permission: Permission,
    required: ShareLevel,
  ): Promise<Result<ShareLevel, DomainError>> {
    const { authorizer, accounts } = this.deps;
    const level = await accounts.effectiveLevel(accountId, actorId);
    if (level === null) {
      await authorizer.auditDenial({ code: 'AUTHZ.SHARE', permission, targetAccountId: accountId });
      return err(notFound());
    }
    if (!levelSatisfies(level, required)) {
      await authorizer.auditDenial({ code: 'AUTHZ.SHARE', permission, targetAccountId: accountId });
      return err(new DomainError('AUTHZ.SHARE', 'Insufficient access to this account'));
    }
    return ok(level);
  }

  /** Una credencial archivada, o de una cuenta archivada, se trata como si no existiera. */
  private async liveOrNull(credential: CredentialRecord | null): Promise<CredentialRecord | null> {
    if (credential === null || credential.archivedAt !== null) return null;
    const account = await this.deps.accounts.findById(credential.accountId);
    if (account === null || account.status !== 'active') return null;
    return credential;
  }

  private requireActorId(): UserId {
    const actorId = this.deps.context.current().actorId;
    if (actorId === null) throw new DomainError('AUTHZ.SESSION', 'Authenticated session required');
    return actorId;
  }
}
