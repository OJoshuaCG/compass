import { z } from 'zod';

import { fixedOrderPageQuerySchema } from './pagination.js';

/**
 * Qué vista de las tareas de rotación se pide (governance §2.2): pendientes dentro de plazo, vencidas
 * (abiertas con el plazo ya cumplido) y completadas. El servidor las resuelve contra su propio reloj.
 */
export const ROTATION_TASK_VIEWS = ['pending', 'overdue', 'completed'] as const;
export type RotationTaskView = (typeof ROTATION_TASK_VIEWS)[number];

export const ROTATION_TASK_TRIGGERS = [
  'user_deactivated',
  'share_revoked',
  'totp_exported',
  'manual',
  'age_policy',
] as const;
export type RotationTaskTrigger = (typeof ROTATION_TASK_TRIGGERS)[number];

export const ROTATION_TASK_STATUSES = ['pending', 'in_progress', 'done', 'cancelled'] as const;
export const ROTATION_TASK_PRIORITIES = ['low', 'normal', 'high'] as const;

/** Orden fijo (por plazo, o por fecha de cierre en las completadas): solo cursor, tamaño y vista. */
export const rotationTasksQuerySchema = fixedOrderPageQuerySchema.extend({
  view: z.enum(ROTATION_TASK_VIEWS).default('pending'),
});
export type RotationTasksQuery = z.infer<typeof rotationTasksQuerySchema>;

const personSchema = z.object({ id: z.uuid(), displayName: z.string() });

/**
 * Una tarea de rotación. No lleva ningún secreto: solo qué credencial hay que cambiar, de qué cuenta y por
 * qué. Para una baja (`trigger = user_deactivated`), `triggeredBy` es la persona que se fue: es lo que
 * convierte la lista en el informe de baja de quien recibe la cuenta (governance §2.4, paso 7).
 */
export const rotationTaskSchema = z.object({
  id: z.uuid(),
  credential: z.object({ id: z.uuid(), label: z.string() }),
  account: z.object({ id: z.uuid(), name: z.string() }),
  trigger: z.enum(ROTATION_TASK_TRIGGERS),
  /** Quién disparó la tarea (la persona dada de baja, quien exportó el segundo factor...); `null` si no aplica. */
  triggeredBy: personSchema.nullable(),
  assignedTo: personSchema,
  priority: z.enum(ROTATION_TASK_PRIORITIES),
  status: z.enum(ROTATION_TASK_STATUSES),
  dueAt: z.iso.datetime(),
  /** Abierta con el plazo ya cumplido, calculado por el servidor. */
  isOverdue: z.boolean(),
  completedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type RotationTask = z.infer<typeof rotationTaskSchema>;
