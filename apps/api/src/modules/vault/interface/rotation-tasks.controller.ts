import { rotationTasksQuerySchema } from '@iam/contracts';
import type { RotationTask } from '@iam/contracts';
import { Controller, Get, Header, Query } from '@nestjs/common';
import type { z } from 'zod';

import { ZodValidationPipe } from '../../../shared/http/zod-validation.pipe.js';
import { ListRotationTasks } from '../application/list-rotation-tasks.js';

/** El alcance depende de la persona (toda la organización o solo lo asignado), así que no se cachea. */
const NO_STORE = 'no-store';

/**
 * Tareas de rotación y, para las de una baja, el informe de baja de quien recibe la cuenta. El alcance lo decide
 * el caso de uso con el rango y los permisos del servidor; ningún parámetro de la petición lo amplía.
 */
@Controller('rotation-tasks')
export class RotationTasksController {
  constructor(private readonly listRotationTasks: ListRotationTasks) {}

  @Header('Cache-Control', NO_STORE)
  @Get()
  async list(
    @Query(new ZodValidationPipe(rotationTasksQuerySchema))
    query: z.infer<typeof rotationTasksQuerySchema>,
  ): Promise<{ data: RotationTask[]; page: { nextCursor: string | null; limit: number } }> {
    const page = await this.listRotationTasks.execute({
      view: query.view,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: [...page.tasks],
      page: { nextCursor: page.nextCursor, limit: query.limit },
    };
  }
}
