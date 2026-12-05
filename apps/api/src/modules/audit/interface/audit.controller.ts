import { auditEventsQuerySchema } from '@iam/contracts';
import type { AuditChainSummary, AuditEventView } from '@iam/contracts';
import { Controller, Get, Query } from '@nestjs/common';
import type { z } from 'zod';

import { ZodValidationPipe } from '../../../shared/http/zod-validation.pipe.js';
import { ReadAuditEvents } from '../application/read-audit-events.js';

/**
 * Lectura de la bitácora. El alcance (toda la organización o el subárbol de quien lee) lo decide el
 * caso de uso con los permisos del servidor; ningún parámetro de la petición puede ampliarlo.
 */
@Controller('audit')
export class AuditController {
  constructor(private readonly readAuditEvents: ReadAuditEvents) {}

  @Get('events')
  async events(
    @Query(new ZodValidationPipe(auditEventsQuerySchema))
    query: z.infer<typeof auditEventsQuerySchema>,
  ): Promise<{ data: AuditEventView[]; page: { nextCursor: string | null; limit: number } }> {
    const page = await this.readAuditEvents.list({
      category: query.type,
      range: query.range,
      search: query.q,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: [...page.events],
      page: { nextCursor: page.nextCursor, limit: query.limit },
    };
  }

  @Get('chain')
  chain(): Promise<AuditChainSummary> {
    return this.readAuditEvents.chainSummary();
  }
}
