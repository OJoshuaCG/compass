/**
 * Acceso de emergencia (docs/business/permissions-and-sharing.md §9, COD-14): quien tiene el permiso
 * `vault.emergency_access` se concede VIEW a una cuenta por una hora, para una urgencia, sin accesos silenciosos.
 *
 * Invariantes de seguridad
 * - Una sola llave, pero fuerte: el permiso `vault.emergency_access` (techo 1: Raíz y Administradores), con la
 *   reautenticación reciente que exige el motor, y un motivo escrito (lo valida el contrato: 10 a 500 caracteres).
 * - Concede VIEW y nada más: sin MANAGE no puede exportar el segundo factor, compartir ni editar. No se renueva sola:
 *   a la hora vence (la vista `effective_access` ignora lo vencido) y pedir otro deja otro evento en la auditoría.
 * - Nadie se concede acceso en silencio: se avisa a quienes gestionan la cuenta (por el outbox, en la misma
 *   transacción) con un texto SIN el nombre de la cuenta ni el motivo, y queda `share.emergency_granted` en la
 *   auditoría con el motivo, el nivel y el vencimiento.
 * - No pisa un acceso directo que ya tiene vigente: se niega con `SHARE.ALREADY_EXISTS` (el índice único solo admite
 *   una compartición directa viva por persona y cuenta). Una vencida sin revocar sí se cierra, como al compartir.
 * - Bloquea la fila de la cuenta: dos peticiones simultáneas no crean dos comparticiones.
 */
import { EMERGENCY_ACCESS_DURATION_MINUTES } from '@iam/contracts';
import type { EmergencyAccessResponse, ErrorCode, Permission } from '@iam/contracts';

import { DomainError, err, ok } from '../../../shared/kernel/index.js';
import type {
  Clock,
  IdGenerator,
  RequestContextReader,
  Result,
  UserId,
} from '../../../shared/kernel/index.js';
import type { Authorizer } from '../../access/index.js';
import type { AuditLog } from '../../audit/index.js';
import type { UnitOfWork } from '../../organization/index.js';
import type { AccountRepository } from './ports/account-repository.js';
import type { ShareRepository } from './ports/share-repository.js';

const MILLISECONDS_PER_MINUTE = 60 * 1000;
const EMERGENCY_LEVEL = 'VIEW';

/** Aviso a una persona que gestiona la cuenta; sale por el outbox en la misma transacción. */
export interface EmergencyAccessNoticeQueue {
  enqueue(notice: { readonly userId: UserId; readonly occurredAt: Date }): Promise<void>;
}

export interface GrantEmergencyAccessDeps {
  readonly context: RequestContextReader;
  readonly uow: UnitOfWork;
  readonly authorizer: Authorizer;
  readonly accounts: AccountRepository;
  readonly shares: ShareRepository;
  readonly notices: EmergencyAccessNoticeQueue;
  readonly ids: IdGenerator;
  readonly audit: AuditLog;
  readonly clock: Clock;
}

export class GrantEmergencyAccess {
  constructor(private readonly deps: GrantEmergencyAccessDeps) {}

  grant(accountId: string, reason: string): Promise<Result<EmergencyAccessResponse, DomainError>> {
    const { context, uow, authorizer, accounts, shares, notices, ids, audit, clock } = this.deps;
    const permission: Permission = 'vault.emergency_access';
    return uow.run(async () => {
      await authorizer.require({ permission });
      const current = context.current();
      const actorId = current.actorId;
      if (actorId === null)
        throw new DomainError('AUTHZ.SESSION', 'Authenticated session required');

      const account = await accounts.findByIdForUpdate(accountId);
      if (account === null) {
        return this.refuse('NOT_FOUND', accountId, 'Account not found');
      }
      if (account.status === 'archived') {
        return this.refuse('ACCOUNT.ARCHIVED', account.id, 'Account is archived');
      }

      const now = clock.now();
      const open = await shares.findOpenByGrantee(account.id, 'user', actorId);
      if (open !== null) {
        const hasExpired = open.expiresAt !== null && open.expiresAt <= now;
        if (!hasExpired) {
          return this.refuse('SHARE.ALREADY_EXISTS', account.id, 'Grantee already has access');
        }
        // La vencida ya no daba acceso, pero el índice único parcial la sigue contando: se cierra.
        await shares.revoke(open.id, now, actorId);
      }

      const expiresAt = new Date(
        now.getTime() + EMERGENCY_ACCESS_DURATION_MINUTES * MILLISECONDS_PER_MINUTE,
      );
      const trimmedReason = reason.trim();
      await shares.insert({
        id: ids.next(),
        accountId: account.id,
        granteeType: 'user',
        granteeId: actorId,
        level: EMERGENCY_LEVEL,
        expiresAt,
        grantedBy: actorId,
        reason: trimmedReason,
      });

      const managerIds = await shares.listLiveManagerIds(account.id, now, actorId);
      for (const managerId of managerIds) {
        await notices.enqueue({ userId: managerId, occurredAt: now });
      }

      // La auditoría va como último paso (ADR 0023).
      await audit.record({
        action: 'share.emergency_granted',
        actorId,
        targetType: 'account',
        targetId: account.id,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: current.requestId,
        metadata: {
          level: EMERGENCY_LEVEL,
          expiresAt: expiresAt.toISOString(),
          reason: trimmedReason,
          notified: managerIds.length,
        },
      });
      return ok({ expiresAt: expiresAt.toISOString() });
    });
  }

  /**
   * Niega por una regla de dominio (la cuenta no existe, está archivada, ya hay un acceso directo) y lo AUDITA como
   * negación: quien sondea cuentas con este permiso no debe pasar sin dejar rastro.
   */
  private async refuse(
    code: ErrorCode,
    targetAccountId: string,
    message: string,
  ): Promise<Result<never, DomainError>> {
    await this.deps.authorizer.auditDenial({
      code,
      permission: 'vault.emergency_access',
      targetAccountId,
    });
    return err(new DomainError(code, message));
  }
}
