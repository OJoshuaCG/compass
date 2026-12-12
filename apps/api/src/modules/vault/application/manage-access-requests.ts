/**
 * Acceso temporal con aprobación (docs/business/governance.md §4, COD-6): solicitar, aprobar, rechazar, cancelar y
 * listar. Al aprobar se crea una compartición con vencimiento; ese es el único camino a un acceso temporal.
 *
 * Invariantes de seguridad
 * - Pedir solo exige ser una persona activa de la organización; decidir exige DOS llaves: el permiso
 *   `access_request.approve` y MANAGE sobre la cuenta concreta (sin acceso a la cuenta, `NOT_FOUND`).
 * - Nadie decide su propia solicitud, aunque tenga el permiso y MANAGE (decisión de la persona dueña, 2026-12-04). El
 *   intento se niega con `ACCESS_REQUEST.SELF_DECISION` y se audita como negación.
 * - Una solicitud se decide una sola vez: la fila se bloquea y, si ya no está pendiente, se niega con
 *   `ACCESS_REQUEST.NOT_PENDING`. Bloquear la cuenta evita dos comparticiones simultáneas.
 * - La compartición vence sola (la vista `effective_access` ignora lo vencido). No pisa un acceso directo vigente:
 *   se niega con `SHARE.ALREADY_EXISTS`; una vencida sin revocar sí se cierra, como al compartir.
 * - Quienes gestionan la cuenta reciben un aviso al crearse la solicitud, por el outbox y en la misma transacción,
 *   SIN el nombre de la cuenta ni el motivo.
 * - Toda decisión escribe su auditoría como último paso (ADR 0023). Las negaciones también se auditan.
 */
import type { CreateAccessRequest, ErrorCode, Permission, ShareLevel } from '@iam/contracts';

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
import { levelSatisfies } from '../domain/share-level.js';
import type {
  AccessRequestRecord,
  AccessRequestRepository,
  AccessRequestView,
} from './ports/access-request-repository.js';
import type { AccountRepository } from './ports/account-repository.js';
import type { ShareRepository } from './ports/share-repository.js';

const MILLISECONDS_PER_MINUTE = 60 * 1000;
const APPROVE_PERMISSION: Permission = 'access_request.approve';

/** Cuántas solicitudes devuelve cada lista; no hay paginación en la v1 (las pendientes de una cuenta son pocas). */
export const ACCESS_REQUEST_LIST_LIMIT = 100;

/** Aviso a una persona que gestiona la cuenta; sale por el outbox en la misma transacción. */
export interface AccessRequestNoticeQueue {
  enqueue(notice: { readonly userId: UserId; readonly occurredAt: Date }): Promise<void>;
}

export interface ManageAccessRequestsDeps {
  readonly context: RequestContextReader;
  readonly uow: UnitOfWork;
  readonly authorizer: Authorizer;
  readonly accounts: AccountRepository;
  readonly shares: ShareRepository;
  readonly requests: AccessRequestRepository;
  readonly notices: AccessRequestNoticeQueue;
  readonly ids: IdGenerator;
  readonly audit: AuditLog;
  readonly clock: Clock;
}

const notFound = (what: string): DomainError => new DomainError('NOT_FOUND', `${what} not found`);

export class ManageAccessRequests {
  constructor(private readonly deps: ManageAccessRequestsDeps) {}

  /**
   * Las solicitudes de la propia persona, de la más reciente a la más antigua. Una aprobada cuyo acceso ya venció se
   * muestra como `expired`: el estado se deduce de la fecha, no se escribe (el vencimiento ya quedó en la auditoría
   * al aprobar y la compartición se ignora sola al vencer).
   */
  listMine(): Promise<readonly AccessRequestView[]> {
    const { uow, authorizer, requests, clock } = this.deps;
    return uow.run(async () => {
      const actor = await authorizer.requireActiveMember();
      const now = clock.now();
      const mine = await requests.listByRequester(actor.id, ACCESS_REQUEST_LIST_LIMIT);
      return mine.map((request) =>
        request.status === 'approved' && request.expiresAt !== null && request.expiresAt <= now
          ? { ...request, status: 'expired' as const }
          : request,
      );
    });
  }

  /** Las pendientes de cuentas que la persona gestiona; solo con el permiso de aprobar. */
  listPending(): Promise<readonly AccessRequestView[]> {
    const { uow, authorizer, requests } = this.deps;
    return uow.run(async () => {
      await authorizer.require({ permission: APPROVE_PERMISSION });
      const actorId = this.requireActorId();
      return requests.listPendingForApprover(actorId, ACCESS_REQUEST_LIST_LIMIT);
    });
  }

  create(input: CreateAccessRequest): Promise<Result<AccessRequestView, DomainError>> {
    const { context, uow, authorizer, accounts, shares, requests, notices, ids, audit, clock } =
      this.deps;
    return uow.run(async () => {
      const actor = await authorizer.requireActiveMember();
      const current = context.current();

      const account = await accounts.findByIdForUpdate(input.accountId);
      if (account === null) return err(notFound('Account'));
      if (account.status === 'archived') {
        return err(new DomainError('ACCOUNT.ARCHIVED', 'Account is archived'));
      }

      const currentLevel = await accounts.effectiveLevel(account.id, actor.id);
      if (currentLevel !== null && levelSatisfies(currentLevel, input.level)) {
        return err(
          new DomainError('ACCESS_REQUEST.ALREADY_HAS_ACCESS', 'Requester already has that level'),
        );
      }
      // Un acceso directo vigente de otro nivel no se puede pisar al aprobar: se pide cambiarlo, no una mejora temporal.
      const open = await shares.findOpenByGrantee(account.id, 'user', actor.id);
      if (open !== null && (open.expiresAt === null || open.expiresAt > clock.now())) {
        return err(new DomainError('SHARE.ALREADY_EXISTS', 'Requester already has direct access'));
      }
      if ((await requests.findPending(account.id, actor.id)) !== null) {
        return err(
          new DomainError('ACCESS_REQUEST.ALREADY_PENDING', 'A request is already pending'),
        );
      }

      const now = clock.now();
      const requestId = ids.next();
      const reason = input.reason.trim();
      await requests.insert({
        id: requestId,
        accountId: account.id,
        requesterId: actor.id,
        level: input.level,
        reason,
        durationMinutes: input.durationMinutes,
      });

      const managerIds = await shares.listLiveManagerIds(account.id, now, actor.id);
      for (const managerId of managerIds) {
        await notices.enqueue({ userId: managerId, occurredAt: now });
      }

      const created = await requests.findViewById(requestId);
      if (created === null) throw new Error('The access request just inserted was not found');

      await audit.record({
        action: 'access_request.created',
        actorId: actor.id,
        targetType: 'account',
        targetId: account.id,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: current.requestId,
        metadata: {
          level: input.level,
          durationMinutes: input.durationMinutes,
          reason,
          notified: managerIds.length,
        },
      });
      return ok(created);
    });
  }

  approve(requestId: string): Promise<Result<AccessRequestView, DomainError>> {
    const { context, uow, authorizer, accounts, shares, requests, ids, audit, clock } = this.deps;
    return uow.run(async () => {
      await authorizer.require({ permission: APPROVE_PERMISSION });
      const current = context.current();
      const actorId = this.requireActorId();

      const decidable = await this.loadDecidable(requestId, actorId);
      if (!decidable.ok) return decidable;
      const request = decidable.value;

      const account = await accounts.findByIdForUpdate(request.accountId);
      if (account === null) return err(notFound('Account'));
      const managed = await this.requireManage(account.id, actorId);
      if (!managed.ok) return managed;
      if (request.status !== 'pending') {
        return err(new DomainError('ACCESS_REQUEST.NOT_PENDING', 'Request is not pending'));
      }
      if (account.status === 'archived') {
        return err(new DomainError('ACCOUNT.ARCHIVED', 'Account is archived'));
      }
      if (!(await shares.userIsActive(request.requesterId))) {
        return err(new DomainError('SHARE.GRANTEE_INVALID', 'Requester is no longer active'));
      }

      const now = clock.now();
      const open = await shares.findOpenByGrantee(account.id, 'user', request.requesterId);
      if (open !== null) {
        const hasExpired = open.expiresAt !== null && open.expiresAt <= now;
        if (!hasExpired) {
          return this.refuse('SHARE.ALREADY_EXISTS', account.id, 'Requester already has access');
        }
        // La vencida ya no daba acceso, pero el índice único parcial la sigue contando: se cierra.
        await shares.revoke(open.id, now, actorId);
      }

      const expiresAt = new Date(now.getTime() + request.durationMinutes * MILLISECONDS_PER_MINUTE);
      const shareId = ids.next();
      await shares.insert({
        id: shareId,
        accountId: account.id,
        granteeType: 'user',
        granteeId: request.requesterId,
        level: request.level,
        expiresAt,
        grantedBy: actorId,
        reason: request.reason,
      });
      await requests.markApproved(request.id, actorId, now, shareId);

      const decided = await requests.findViewById(request.id);
      if (decided === null) throw new Error('The access request just approved was not found');

      await audit.record({
        action: 'access_request.approved',
        actorId,
        targetType: 'account',
        targetId: account.id,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: current.requestId,
        metadata: {
          level: request.level,
          requesterId: request.requesterId,
          shareId,
          expiresAt: expiresAt.toISOString(),
        },
      });
      return ok(decided);
    });
  }

  deny(requestId: string): Promise<Result<AccessRequestView, DomainError>> {
    const { context, uow, authorizer, accounts, requests, audit, clock } = this.deps;
    return uow.run(async () => {
      await authorizer.require({ permission: APPROVE_PERMISSION });
      const current = context.current();
      const actorId = this.requireActorId();

      const decidable = await this.loadDecidable(requestId, actorId);
      if (!decidable.ok) return decidable;
      const request = decidable.value;

      const account = await accounts.findByIdForUpdate(request.accountId);
      if (account === null) return err(notFound('Account'));
      const managed = await this.requireManage(account.id, actorId);
      if (!managed.ok) return managed;
      if (request.status !== 'pending') {
        return err(new DomainError('ACCESS_REQUEST.NOT_PENDING', 'Request is not pending'));
      }

      await requests.markDenied(request.id, actorId, clock.now());
      const decided = await requests.findViewById(request.id);
      if (decided === null) throw new Error('The access request just denied was not found');

      await audit.record({
        action: 'access_request.denied',
        actorId,
        targetType: 'account',
        targetId: account.id,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: current.requestId,
        metadata: { level: request.level, requesterId: request.requesterId },
      });
      return ok(decided);
    });
  }

  /** Quien pidió retira su propia solicitud mientras sigue pendiente. */
  cancel(requestId: string): Promise<Result<AccessRequestView, DomainError>> {
    const { context, uow, authorizer, requests, audit } = this.deps;
    return uow.run(async () => {
      const actor = await authorizer.requireActiveMember();
      const current = context.current();

      const request = await requests.findByIdForUpdate(requestId);
      // Una solicitud ajena responde igual que una inexistente: no se confirma que exista.
      if (request === null || request.requesterId !== actor.id) {
        return err(notFound('Access request'));
      }
      if (request.status !== 'pending') {
        return err(new DomainError('ACCESS_REQUEST.NOT_PENDING', 'Request is not pending'));
      }

      await requests.markCancelled(request.id);
      const cancelled = await requests.findViewById(request.id);
      if (cancelled === null) throw new Error('The access request just cancelled was not found');

      await audit.record({
        action: 'access_request.cancelled',
        actorId: actor.id,
        targetType: 'account',
        targetId: request.accountId,
        outcome: 'success',
        reasonCode: null,
        ip: null,
        requestId: current.requestId,
        metadata: { level: request.level },
      });
      return ok(cancelled);
    });
  }

  /** Carga la solicitud bloqueada y comprueba que exista y no sea la propia. El estado se mira DESPUÉS de comprobar MANAGE: quien no gestiona la cuenta no debe poder sondear en qué estado está una solicitud ajena. */
  private async loadDecidable(
    requestId: string,
    actorId: UserId,
  ): Promise<Result<AccessRequestRecord, DomainError>> {
    const request = await this.deps.requests.findByIdForUpdate(requestId);
    if (request === null) return err(notFound('Access request'));
    if (request.requesterId === actorId) {
      return this.refuse('ACCESS_REQUEST.SELF_DECISION', request.accountId, 'Own request');
    }
    return ok(request);
  }

  /** Segunda llave: MANAGE sobre la cuenta concreta (misma regla que en `ManageShares`). */
  private async requireManage(
    accountId: string,
    actorId: UserId,
  ): Promise<Result<ShareLevel, DomainError>> {
    const { authorizer, accounts } = this.deps;
    const level = await accounts.effectiveLevel(accountId, actorId);
    if (level === null) return err(notFound('Account'));
    if (!levelSatisfies(level, 'MANAGE')) {
      await authorizer.auditDenial({
        code: 'AUTHZ.SHARE',
        permission: APPROVE_PERMISSION,
        targetAccountId: accountId,
      });
      return err(new DomainError('AUTHZ.SHARE', 'Insufficient access to this account'));
    }
    return ok(level);
  }

  /** Niega por una regla de dominio y la AUDITA como negación. */
  private async refuse(
    code: ErrorCode,
    targetAccountId: string,
    message: string,
  ): Promise<Result<never, DomainError>> {
    await this.deps.authorizer.auditDenial({
      code,
      permission: APPROVE_PERMISSION,
      targetAccountId,
    });
    return err(new DomainError(code, message));
  }

  private requireActorId(): UserId {
    const actorId = this.deps.context.current().actorId;
    if (actorId === null) throw new DomainError('AUTHZ.SESSION', 'Authenticated session required');
    return actorId;
  }
}
