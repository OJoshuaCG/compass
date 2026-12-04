import type { AccessRequestStatus, ShareLevel } from '@iam/contracts';

import type { UserId } from '../../../../shared/kernel/index.js';

export interface AccessRequestRecord {
  readonly id: string;
  readonly accountId: string;
  readonly requesterId: string;
  readonly level: ShareLevel;
  readonly reason: string;
  readonly durationMinutes: number;
  readonly status: AccessRequestStatus;
  readonly decidedBy: string | null;
  readonly decidedAt: Date | null;
  readonly shareId: string | null;
  readonly createdAt: Date;
}

/** Una solicitud con los nombres visibles y, si se aprobó, cuándo vence el acceso concedido. */
export interface AccessRequestView extends AccessRequestRecord {
  readonly accountName: string;
  readonly requesterName: string;
  readonly expiresAt: Date | null;
}

export interface NewAccessRequest {
  readonly id: string;
  readonly accountId: string;
  readonly requesterId: UserId;
  readonly level: ShareLevel;
  readonly reason: string;
  readonly durationMinutes: number;
}

/** Todo corre en la transacción en curso, con la organización fijada por RLS. */
export interface AccessRequestRepository {
  insert(request: NewAccessRequest): Promise<void>;
  /** Bloquea la fila: dos decisiones simultáneas sobre la misma solicitud se serializan. */
  findByIdForUpdate(id: string): Promise<AccessRequestRecord | null>;
  findPending(accountId: string, requesterId: string): Promise<AccessRequestRecord | null>;
  /** Las solicitudes de la persona, de la más reciente a la más antigua. */
  listByRequester(requesterId: string, limit: number): Promise<readonly AccessRequestView[]>;
  /**
   * Solicitudes pendientes de cuentas ACTIVAS que `approverId` gestiona hoy (MANAGE vigente en `effective_access`),
   * sin las que el propio `approverId` pidió: nadie decide su propia solicitud.
   */
  listPendingForApprover(approverId: string, limit: number): Promise<readonly AccessRequestView[]>;
  findViewById(id: string): Promise<AccessRequestView | null>;
  markApproved(id: string, decidedBy: UserId, decidedAt: Date, shareId: string): Promise<void>;
  markDenied(id: string, decidedBy: UserId, decidedAt: Date): Promise<void>;
  markCancelled(id: string): Promise<void>;
  /**
   * Solicitudes aprobadas cuya compartición ya venció y siguen marcadas `approved`: las pasa a `expired` y devuelve
   * lo necesario para auditarlas. Idempotente: repetirlo no devuelve las ya marcadas.
   */
  markExpired(now: Date): Promise<readonly AccessRequestRecord[]>;
}
