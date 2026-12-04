import { createAccessRequestSchema } from '@iam/contracts';
import type { AccessRequest, CreateAccessRequest } from '@iam/contracts';
import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';

import { unwrap } from '../../../shared/http/http-decorators.js';
import { ZodValidationPipe } from '../../../shared/http/zod-validation.pipe.js';
import { ManageAccessRequests } from '../application/manage-access-requests.js';
import type { AccessRequestView } from '../application/ports/access-request-repository.js';

const uuidPipe = new ZodValidationPipe(z.uuid());

const toAccessRequest = (request: AccessRequestView): AccessRequest => ({
  id: request.id,
  accountId: request.accountId,
  accountName: request.accountName,
  requesterId: request.requesterId,
  requesterName: request.requesterName,
  level: request.level,
  reason: request.reason,
  durationMinutes: request.durationMinutes,
  status: request.status,
  createdAt: request.createdAt.toISOString(),
  decidedAt: request.decidedAt === null ? null : request.decidedAt.toISOString(),
  expiresAt: request.expiresAt === null ? null : request.expiresAt.toISOString(),
});

/**
 * Acceso temporal con aprobación (COD-6). Ninguna ruta lleva `@Idempotent()`: una respuesta guardada se reproduciría
 * sin volver a autorizar ni auditar, y cada decisión debe dejar su evento.
 */
@Controller('access-requests')
export class AccessRequestsController {
  constructor(private readonly manageAccessRequests: ManageAccessRequests) {}

  /** Las solicitudes de la propia persona. */
  @Get('mine')
  async listMine(): Promise<{ data: AccessRequest[] }> {
    const requests = await this.manageAccessRequests.listMine();
    return { data: requests.map(toAccessRequest) };
  }

  /** Las pendientes de cuentas que la persona gestiona; solo con el permiso de aprobar. */
  @Get('pending')
  async listPending(): Promise<{ data: AccessRequest[] }> {
    const requests = await this.manageAccessRequests.listPending();
    return { data: requests.map(toAccessRequest) };
  }

  @Post()
  async create(
    @Body(new ZodValidationPipe(createAccessRequestSchema)) body: CreateAccessRequest,
  ): Promise<AccessRequest> {
    return toAccessRequest(unwrap(await this.manageAccessRequests.create(body)));
  }

  @Post(':requestId/approve')
  @HttpCode(200)
  async approve(@Param('requestId', uuidPipe) requestId: string): Promise<AccessRequest> {
    return toAccessRequest(unwrap(await this.manageAccessRequests.approve(requestId)));
  }

  @Post(':requestId/deny')
  @HttpCode(200)
  async deny(@Param('requestId', uuidPipe) requestId: string): Promise<AccessRequest> {
    return toAccessRequest(unwrap(await this.manageAccessRequests.deny(requestId)));
  }

  @Post(':requestId/cancel')
  @HttpCode(200)
  async cancel(@Param('requestId', uuidPipe) requestId: string): Promise<AccessRequest> {
    return toAccessRequest(unwrap(await this.manageAccessRequests.cancel(requestId)));
  }
}
