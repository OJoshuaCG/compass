import { updateSecurityRecipientEventsRequestSchema } from '@iam/contracts';
import type {
  SecurityLinkCodeResponse,
  SecurityRecipientsResponse,
  UpdateSecurityRecipientEventsRequest,
} from '@iam/contracts';
import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';

import { unwrap } from '../../../shared/http/http-decorators.js';
import { ZodValidationPipe } from '../../../shared/http/zod-validation.pipe.js';
import type { UserId } from '../../../shared/kernel/index.js';
import { ManageAlertRecipients } from '../application/manage-alert-recipients.js';

/**
 * Sin `@Idempotent` y sin caché: la respuesta de «vincular» lleva el código de un solo uso. Cada acción pide
 * `alerts.security.manage` (con reautenticación) en el caso de uso; las que recaen en otra persona, además, la
 * jerarquía. El chat de cada persona nunca sale en una respuesta.
 */
@Controller('integrations/security-recipients')
export class SecurityRecipientsController {
  constructor(private readonly recipients: ManageAlertRecipients) {}

  @Header('Cache-Control', 'no-store')
  @Get()
  async list(): Promise<SecurityRecipientsResponse> {
    const rows = unwrap(await this.recipients.list());
    return {
      data: rows.map((row) => ({
        userId: row.userId,
        displayName: row.displayName,
        status: row.status,
        eventCodes: [...row.eventCodes],
        linkExpiresAt: row.linkExpiresAt?.toISOString() ?? null,
        linkedAt: row.linkedAt?.toISOString() ?? null,
        isSelf: row.isSelf,
      })),
    };
  }

  /** Genera el código con el que la persona vincula su chat; reinicia un vínculo anterior. */
  @Header('Cache-Control', 'no-store')
  @Post('link')
  async startLink(): Promise<SecurityLinkCodeResponse> {
    const issued = unwrap(await this.recipients.startLink());
    return { code: issued.code, expiresAt: issued.expiresAt.toISOString() };
  }

  @Header('Cache-Control', 'no-store')
  @Put('me/events')
  @HttpCode(204)
  async setOwnEvents(
    @Body(new ZodValidationPipe(updateSecurityRecipientEventsRequestSchema))
    body: UpdateSecurityRecipientEventsRequest,
  ): Promise<void> {
    unwrap(await this.recipients.setOwnEventCodes(body.eventCodes));
  }

  @Header('Cache-Control', 'no-store')
  @Delete(':userId')
  @HttpCode(204)
  async unlink(@Param('userId', new ZodValidationPipe(z.uuid())) userId: string): Promise<void> {
    unwrap(await this.recipients.unlink(userId as UserId));
  }
}
