/**
 * Destinatarios de los avisos de seguridad por Telegram (COD-25, ADR 0047): quién los recibe, vincular el propio
 * chat, darse de baja o quitar a alguien, y elegir qué eventos llegan.
 *
 * Invariantes de seguridad
 * - Ver la lista, vincular y quitar a OTRA persona exigen `alerts.security.manage` (reautenticación y auditoría
 *   crítica según el catálogo); sobre otra persona se pasa `targetUserId` y el motor aplica la jerarquía: un
 *   Administrador no puede quitar a la Raíz ni a quien no gestiona.
 * - Darse de baja uno mismo y elegir los propios eventos solo piden una persona activa: el chat es un dato
 *   personal y quien perdió el permiso (o el rol) debe poder retirarlo. Nadie cambia los eventos de otra persona.
 * - Nadie fija el chat de otra persona. La fila solo pasa a «vinculada» cuando el bot recibe el código que
 *   generó su dueña (lo hace el comando de vinculación, no una ruta HTTP).
 * - El código viaja una sola vez en la respuesta y se guarda su huella. Nunca se audita ni se registra.
 * - Todo lo que puede responder con `err` va ANTES de la primera escritura: la unidad de trabajo confirma
 *   cualquier retorno que no lance. La auditoría es el último paso de cada escritura.
 */
import { DomainError, err, ok } from '../../../shared/kernel/index.js';
import type { Clock, RequestContextReader, Result, UserId } from '../../../shared/kernel/index.js';
import type { Authorizer } from '../../access/index.js';
import type { AuditLog } from '../../audit/index.js';
import type { CryptoPrimitives } from '../../crypto/index.js';
import type { UnitOfWork } from '../../organization/index.js';
import {
  LINK_CODE_BYTES,
  LINK_CODE_TTL_MS,
  SECURITY_ALERT_EVENT_CODES,
  isSecurityAlertEventCode,
} from '../domain/alert-recipient.js';
import type { SecurityAlertEventCode } from '../domain/alert-recipient.js';
import type { AlertRecipientRecord, AlertRecipientStore } from './ports/alert-recipient-store.js';
import type { IntegrationRepository } from './ports/integration-repository.js';
import { recordOrThrow } from './record-or-throw.js';

const MANAGE_PERMISSION = 'alerts.security.manage';
const AUDIT_TARGET_TYPE = 'user';
const HEX_RADIX = 16;
const HEX_DIGITS_PER_BYTE = 2;

export interface ManageAlertRecipientsDeps {
  readonly context: RequestContextReader;
  readonly uow: UnitOfWork;
  readonly authorizer: Authorizer;
  readonly recipients: AlertRecipientStore;
  readonly integrations: Pick<IntegrationRepository, 'findActiveByKind'>;
  readonly primitives: Pick<CryptoPrimitives, 'randomBytes' | 'sha256'>;
  readonly audit: AuditLog;
  readonly clock: Clock;
}

export interface ManagedRecipient extends AlertRecipientRecord {
  /** La fila es la de quien consulta: la pantalla le ofrece vincular o darse de baja. */
  readonly isSelf: boolean;
}

export interface LinkCodeIssued {
  /** Se muestra una sola vez; la base guarda solo su huella. */
  readonly code: string;
  readonly expiresAt: Date;
}

export class ManageAlertRecipients {
  constructor(private readonly deps: ManageAlertRecipientsDeps) {}

  list(): Promise<Result<readonly ManagedRecipient[], DomainError>> {
    const { uow, authorizer, recipients } = this.deps;
    return uow.run(async () => {
      await authorizer.require({ permission: MANAGE_PERMISSION });
      const actorId = this.requireActorId();
      const records = await recipients.list();
      return ok(records.map((record) => ({ ...record, isSelf: record.userId === actorId })));
    });
  }

  /** Genera el código con el que la persona vincula su chat; reinicia un vínculo anterior. */
  startLink(): Promise<Result<LinkCodeIssued, DomainError>> {
    const { uow, authorizer, recipients, integrations, audit, context, clock, primitives } =
      this.deps;
    return uow.run(async () => {
      await authorizer.require({ permission: MANAGE_PERMISSION });
      const actorId = this.requireActorId();
      if ((await integrations.findActiveByKind('telegram_security')) === null) {
        // Sin bot configurado el código no serviría para nada.
        return err(
          new DomainError(
            'INTEGRATIONS.SECURITY_CHANNEL_MISSING',
            'There is no active security channel to link a chat to',
          ),
        );
      }

      // Si ya estaba vinculada, el chat anterior se borra al reiniciar: queda dicho en la auditoría.
      const replacedLink = (await recipients.findForUpdate(actorId))?.status === 'linked';
      const code = toHex(primitives.randomBytes(LINK_CODE_BYTES));
      const expiresAt = new Date(clock.now().getTime() + LINK_CODE_TTL_MS);
      await recipients.startLink(
        actorId,
        primitives.sha256(new TextEncoder().encode(code)),
        expiresAt,
      );
      await recordOrThrow(audit, {
        action: 'integration.recipient_link_started',
        actorId,
        targetType: AUDIT_TARGET_TYPE,
        targetId: actorId,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: context.current().requestId,
        metadata: { replacedLink },
      });
      return ok({ code, expiresAt });
    });
  }

  /** Da de baja a la persona (ella misma u otra que el motor permita). Repetirlo no escribe ni audita. */
  unlink(targetUserId: UserId): Promise<Result<null, DomainError>> {
    const { uow, recipients, audit, context } = this.deps;
    return uow.run(async () => {
      const actorId = this.requireActorId();
      await this.requireAuthority(targetUserId);
      const current = await recipients.findForUpdate(targetUserId);
      if (current === null) return err(new DomainError('NOT_FOUND', 'Recipient not found'));
      if (current.status === 'unlinked') return ok(null);

      await recipients.unlink(targetUserId);
      await recordOrThrow(audit, {
        action: 'integration.recipient_unlinked',
        actorId,
        targetType: AUDIT_TARGET_TYPE,
        targetId: targetUserId,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: context.current().requestId,
        metadata: { self: targetUserId === actorId },
      });
      return ok(null);
    });
  }

  /** Elige qué eventos recibe quien consulta. Al menos uno: para no recibir ninguno se da de baja. */
  setOwnEventCodes(requestedCodes: readonly string[]): Promise<Result<null, DomainError>> {
    const { uow, authorizer, recipients, audit, context } = this.deps;
    return uow.run(async () => {
      const actor = await authorizer.requireActiveMember();
      const eventCodes = normalizeEventCodes(requestedCodes);
      if (eventCodes === null) {
        return err(
          new DomainError('VALIDATION.FAILED', 'Invalid alert event codes', {
            field: 'eventCodes',
          }),
        );
      }
      const current = await recipients.findForUpdate(actor.id);
      if (current === null) return err(new DomainError('NOT_FOUND', 'Recipient not found'));

      await recipients.setEventCodes(actor.id, eventCodes);
      await recordOrThrow(audit, {
        action: 'integration.recipient_events_updated',
        actorId: actor.id,
        targetType: AUDIT_TARGET_TYPE,
        targetId: actor.id,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: context.current().requestId,
        metadata: { eventCodes: eventCodes.join(',') },
      });
      return ok(null);
    });
  }

  /**
   * Uno mismo solo necesita ser una persona activa (puede retirar su propio chat aunque ya no tenga el permiso);
   * sobre otra persona hace falta el permiso y el motor aplica la jerarquía.
   */
  private async requireAuthority(targetUserId: UserId): Promise<void> {
    const { authorizer } = this.deps;
    if (targetUserId === this.requireActorId()) {
      await authorizer.requireActiveMember();
      return;
    }
    await authorizer.require({ permission: MANAGE_PERMISSION, targetUserId });
  }

  private requireActorId(): UserId {
    const actorId = this.deps.context.current().actorId;
    if (actorId === null) throw new DomainError('AUTHZ.SESSION', 'Authenticated session required');
    return actorId;
  }
}

/** Los códigos sin repetir, en el orden de la lista cerrada; `null` si hay alguno desconocido o ninguno. */
function normalizeEventCodes(requested: readonly string[]): SecurityAlertEventCode[] | null {
  if (requested.length === 0 || !requested.every(isSecurityAlertEventCode)) return null;
  const wanted = new Set<string>(requested);
  return SECURITY_ALERT_EVENT_CODES.filter((code) => wanted.has(code));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) =>
    byte.toString(HEX_RADIX).padStart(HEX_DIGITS_PER_BYTE, '0'),
  ).join('');
}
