import { ROTATION_TASK_VIEWS } from '@iam/contracts';
import { z } from 'zod';

/**
 * Estado de las tareas de rotación en la URL (docs/frontend.md §6.2): la vista y el límite. Cada
 * campo degrada a un valor válido con `.catch`; el cursor no va en la URL porque caduca.
 */
export const rotationTasksSearchSchema = z.object({
  view: z.enum(ROTATION_TASK_VIEWS).default('pending').catch('pending'),
  limit: z
    .union([z.literal(10), z.literal(25), z.literal(50), z.literal(100)])
    .default(25)
    .catch(25),
});
