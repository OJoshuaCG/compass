/**
 * SENSIBLE (ruta protegida: bóveda y autorización). Esta prueba la debe revisar una persona.
 *
 * Protege quién ve qué de las tareas de rotación (el informe de baja): toda la organización solo para Raíz y
 * Administradores, solo lo asignado para el resto, y nada sin el permiso, con la negación auditada.
 */
import { describe, expect, it, vi } from 'vitest';

import { DomainError, RANK } from '../../../shared/kernel/index.js';
import type { Rank } from '../../../shared/kernel/index.js';
import type { UnitOfWork } from '../../organization/index.js';
import { ListRotationTasks } from './list-rotation-tasks.js';
import type {
  RotationTaskPage,
  RotationTaskReadQuery,
  RotationTaskReader,
  RotationTaskRow,
} from './ports/rotation-task-store.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const ACTOR_ID = 'actor-1';

const taskRow = (overrides: Partial<RotationTaskRow> = {}): RotationTaskRow => ({
  id: 'task-1',
  credentialId: 'credential-1',
  credentialLabel: 'Acceso principal',
  accountId: 'account-1',
  accountName: 'Cuenta de la marca',
  trigger: 'user_deactivated',
  triggeredById: 'leaver-1',
  triggeredByName: 'Persona Saliente',
  assignedToId: ACTOR_ID,
  assignedToName: 'Quien recibe',
  priority: 'high',
  status: 'pending',
  dueAt: new Date(NOW.getTime() + HOUR_MS),
  completedAt: null,
  createdAt: new Date(NOW.getTime() - HOUR_MS),
  ...overrides,
});

function setup(options: { rank?: Rank; allowed?: boolean; page?: RotationTaskPage } = {}) {
  const {
    rank = RANK.ADMINISTRATOR,
    allowed = true,
    page = { rows: [], nextCursor: null },
  } = options;
  const list = vi.fn<RotationTaskReader['list']>(() => Promise.resolve(page));
  const require = vi.fn(() =>
    allowed
      ? Promise.resolve([])
      : Promise.reject(new DomainError('AUTHZ.PERMISSION', 'Action not allowed')),
  );
  const requireActiveMember = vi.fn(() => Promise.resolve({ id: ACTOR_ID, rank }));
  const uow: UnitOfWork = { run: (fn) => fn(), runIndependent: (fn) => fn() };
  const useCase = new ListRotationTasks({
    uow,
    authorizer: { require, requireActiveMember } as never,
    reader: { list },
    clock: { now: () => NOW },
  });
  return { useCase, list, require };
}

const lastQuery = (list: ReturnType<typeof setup>['list']): RotationTaskReadQuery => {
  const query = list.mock.calls.at(-1)?.[0];
  if (query === undefined) throw new Error('the reader was not called');
  return query;
};

describe('ListRotationTasks', () => {
  it.each([
    ['the Root', RANK.ROOT],
    ['an Administrator', RANK.ADMINISTRATOR],
  ])('shows %s the tasks of the whole organization', async (_label, rank) => {
    const { useCase, list } = setup({ rank });

    await useCase.execute({ view: 'pending', limit: 25 });

    expect(lastQuery(list).scope).toEqual({ kind: 'organization' });
  });

  it.each([
    ['a Leader', RANK.LEADER],
    ['an Operator', RANK.OPERATOR],
  ])('shows %s only the tasks assigned to them', async (_label, rank) => {
    const { useCase, list } = setup({ rank });

    await useCase.execute({ view: 'pending', limit: 25 });

    expect(lastQuery(list).scope).toEqual({ kind: 'assignee', userId: ACTOR_ID });
  });

  it('requires the rotation permission and reads nothing without it', async () => {
    const { useCase, list, require } = setup({ allowed: false });

    await expect(useCase.execute({ view: 'pending', limit: 25 })).rejects.toMatchObject({
      code: 'AUTHZ.PERMISSION',
    });

    expect(require).toHaveBeenCalledWith({ permission: 'rotation.manage' });
    expect(list).not.toHaveBeenCalled();
  });

  it('passes the view, the page size, the cursor and the server clock to the reader', async () => {
    const { useCase, list } = setup();

    await useCase.execute({ view: 'completed', limit: 10, cursor: 'opaque' });

    expect(lastQuery(list)).toMatchObject({
      view: 'completed',
      limit: 10,
      cursor: 'opaque',
      now: NOW,
    });
  });

  it('maps rows to the contract and flags an open task past its deadline as overdue', async () => {
    const { useCase } = setup({
      page: {
        rows: [
          taskRow({ id: 'late', dueAt: new Date(NOW.getTime() - HOUR_MS) }),
          taskRow({ id: 'on-time' }),
          taskRow({
            id: 'done',
            status: 'done',
            dueAt: new Date(NOW.getTime() - HOUR_MS),
            completedAt: NOW,
          }),
        ],
        nextCursor: 'next',
      },
    });

    const result = await useCase.execute({ view: 'pending', limit: 25 });

    expect(result.nextCursor).toBe('next');
    expect(result.tasks.map((task) => [task.id, task.isOverdue])).toEqual([
      ['late', true],
      ['on-time', false],
      ['done', false],
    ]);
    expect(result.tasks[1]).toMatchObject({
      credential: { id: 'credential-1', label: 'Acceso principal' },
      account: { id: 'account-1', name: 'Cuenta de la marca' },
      triggeredBy: { id: 'leaver-1', displayName: 'Persona Saliente' },
      assignedTo: { id: ACTOR_ID, displayName: 'Quien recibe' },
      completedAt: null,
    });
  });

  it('returns no triggering person for a task that has none', async () => {
    const { useCase } = setup({
      page: {
        rows: [taskRow({ triggeredById: null, triggeredByName: null, trigger: 'manual' })],
        nextCursor: null,
      },
    });

    const result = await useCase.execute({ view: 'pending', limit: 25 });

    expect(result.tasks[0]?.triggeredBy).toBeNull();
  });
});
