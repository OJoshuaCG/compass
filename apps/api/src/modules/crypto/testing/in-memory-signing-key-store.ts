import type {
  RetireDenialReason,
  SigningKeyStore,
  StoredSigningKey,
} from '../application/ports/signing-keys.js';

/** Lo que el almacén real deja en `platform_audit_events` por cada cambio (migración 0047). */
export interface RecordedAuditEvent {
  readonly action: 'added' | 'retired' | 'retire_denied';
  readonly kid: string;
  readonly actor: string;
  readonly reason?: RetireDenialReason;
}

/** Almacén de claves de firma en memoria para pruebas unitarias. */
export class InMemorySigningKeyStore implements SigningKeyStore {
  private readonly active = new Map<string, StoredSigningKey>();
  readonly auditEvents: RecordedAuditEvent[] = [];

  listActive(): Promise<readonly StoredSigningKey[]> {
    return Promise.resolve([...this.active.values()]);
  }

  add(key: StoredSigningKey, actor: string): Promise<void> {
    this.active.set(key.kid, key);
    this.auditEvents.push({ action: 'added', kid: key.kid, actor });
    return Promise.resolve();
  }

  addInitial(key: StoredSigningKey): Promise<void> {
    if (this.active.size > 0)
      return Promise.reject(new Error('An active signing key already exists'));
    this.active.set(key.kid, key);
    this.auditEvents.push({ action: 'added', kid: key.kid, actor: 'system:api-process' });
    return Promise.resolve();
  }

  recordRetireDenied(kid: string, reason: RetireDenialReason, actor: string): Promise<void> {
    this.auditEvents.push({ action: 'retire_denied', kid, actor, reason });
    return Promise.resolve();
  }

  retire(kid: string, actor: string): Promise<boolean> {
    const wasActive = this.active.delete(kid);
    // Como la base de datos: lo que no se retiró no se audita.
    if (wasActive) this.auditEvents.push({ action: 'retired', kid, actor });
    return Promise.resolve(wasActive);
  }
}
