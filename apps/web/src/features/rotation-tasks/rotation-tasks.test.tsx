import type { Permission, RotationTask } from '@iam/contracts';
import { resources } from '@iam/i18n';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { axeViolations } from '../../test/axe';
import { jsonResponse, meFixture, problem, stubApi } from '../../test/fake-api';
import { es } from '../../test/helpers';
import { renderApp } from '../../test/render-app';

const c = es.common;

const ANA = { id: '5c9e6f3e-4c1a-4a53-9d9e-6b0f0a1f7a01', displayName: 'Ana Pérez' };
const LUIS = { id: '7d2b1c40-9a6e-4f0b-8f3a-2c5d9e1b6a02', displayName: 'Luis Gómez' };
const MARTA = { id: '3a1f5e92-6b7c-4d08-9e1a-4f2b8c7d0e03', displayName: 'Marta Ríos' };
const INSTAGRAM_ACCOUNT = {
  id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
  name: 'Instagram · Marca MX',
};
const MAIL_ACCOUNT = { id: '1b2c3d4e-5f60-4a71-8b92-0c1d2e3f4a5b', name: 'Correo de soporte' };

const IN_THREE_DAYS = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
const TWO_DAYS_AGO = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();

function taskFixture(overrides: Partial<RotationTask> & { id: string }): RotationTask {
  return {
    credential: { id: 'c0000000-0000-4000-8000-000000000001', label: 'Contraseña principal' },
    account: INSTAGRAM_ACCOUNT,
    trigger: 'manual',
    triggeredBy: null,
    assignedTo: ANA,
    priority: 'normal',
    status: 'pending',
    dueAt: IN_THREE_DAYS,
    isOverdue: false,
    completedAt: null,
    createdAt: '2026-11-20T10:00:00.000Z',
    ...overrides,
  };
}

const OFFBOARDING = taskFixture({
  id: '11111111-1111-4111-8111-111111111111',
  trigger: 'user_deactivated',
  triggeredBy: LUIS,
  priority: 'high',
  assignedTo: MARTA,
});
const REVOKED_SHARE = taskFixture({
  id: '22222222-2222-4222-8222-222222222222',
  trigger: 'share_revoked',
  triggeredBy: LUIS,
  account: MAIL_ACCOUNT,
  credential: { id: 'c0000000-0000-4000-8000-000000000002', label: 'Acceso del buzón' },
});
const OVERDUE = taskFixture({
  id: '33333333-3333-4333-8333-333333333333',
  trigger: 'totp_exported',
  triggeredBy: ANA,
  dueAt: TWO_DAYS_AGO,
  isOverdue: true,
  priority: 'low',
  credential: { id: 'c0000000-0000-4000-8000-000000000003', label: 'Segundo factor' },
});
const DONE = taskFixture({
  id: '44444444-4444-4444-8444-444444444444',
  trigger: 'age_policy',
  status: 'done',
  completedAt: '2026-11-28T16:45:00.000Z',
});
const CANCELLED = taskFixture({
  id: '55555555-5555-4555-8555-555555555555',
  status: 'cancelled',
  completedAt: null,
  credential: { id: 'c0000000-0000-4000-8000-000000000005', label: 'Credencial retirada' },
});

const TASKS_BY_VIEW: Record<string, RotationTask[]> = {
  pending: [OFFBOARDING, REVOKED_SHARE],
  overdue: [OVERDUE],
  completed: [DONE, CANCELLED],
};

type TasksApiOptions = {
  permissions?: Permission[];
  tasksByView?: Record<string, RotationTask[]>;
};

function tasksApi({
  permissions = ['rotation.manage'],
  tasksByView = TASKS_BY_VIEW,
}: TasksApiOptions = {}) {
  return stubApi({
    'GET /me': jsonResponse(meFixture({ permissions })),
    'GET /rotation-tasks': ({ search }) =>
      jsonResponse({
        data: tasksByView[search.get('view') ?? 'pending'] ?? [],
        page: { nextCursor: search.get('cursor') === null ? 'cursor-2' : null, limit: 25 },
      }),
  });
}

const lastTasksCall = (api: ReturnType<typeof tasksApi>) =>
  api.callsTo('GET', '/rotation-tasks').at(-1);
const tasksTable = () => screen.findByRole('table', { name: c['rotationTasks.caption'] });
const sidebar = () => screen.getByRole('navigation', { name: c['nav.label'] });

describe('rotation tasks list', () => {
  it('lists the pending tasks by default, with the self-closing note and no accessibility violations', async () => {
    const api = tasksApi();
    const { container } = renderApp('/rotation-tasks');
    expect(
      await screen.findByRole('heading', { level: 1, name: c['rotationTasks.title'] }),
    ).toBeInTheDocument();
    expect(screen.getByText(c['rotationTasks.note'])).toBeVisible();

    const table = await tasksTable();
    expect(await within(table).findByText('Contraseña principal')).toBeVisible();
    expect(within(table).getByText('Acceso del buzón')).toBeVisible();
    expect(Object.fromEntries(lastTasksCall(api)?.search ?? [])).toEqual({
      view: 'pending',
      limit: '25',
    });
    expect(screen.getByRole('button', { name: c['rotationTasks.views.pending'] })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await axeViolations(container)).toEqual([]);
  });

  it('shows the offboarding report: "Baja de" the person who left, and who got the task', async () => {
    tasksApi();
    renderApp('/rotation-tasks');
    const table = await tasksTable();
    expect(await within(table).findByText('Baja de Luis Gómez')).toBeVisible();
    // La columna «Asignada a» importa para quien ve toda la organización.
    expect(
      within(table).getByRole('columnheader', { name: c['rotationTasks.col.assignee'] }),
    ).toBeInTheDocument();
    expect(within(table).getByText('Marta Ríos')).toBeVisible();
    expect(within(table).getAllByText('Ana Pérez').length).toBeGreaterThan(0);
  });

  it('translates the origin of the other triggers and names who caused them', async () => {
    tasksApi({ tasksByView: { pending: [REVOKED_SHARE, OVERDUE, DONE] } });
    renderApp('/rotation-tasks');
    const table = await tasksTable();
    expect(await within(table).findByText(c['rotationTasks.trigger.share_revoked'])).toBeVisible();
    expect(within(table).getByText(c['rotationTasks.trigger.totp_exported'])).toBeVisible();
    expect(within(table).getByText(c['rotationTasks.trigger.age_policy'])).toBeVisible();
    expect(within(table).getByText('Por Luis Gómez')).toBeVisible();
    // Nunca una clave de i18n a la vista.
    expect(within(table).queryByText(/^rotationTasks\./)).toBeNull();
  });

  it('shows the priority with text and not only with colour', async () => {
    tasksApi();
    renderApp('/rotation-tasks');
    const table = await tasksTable();
    expect(await within(table).findByText(c['rotationTasks.priority.high'])).toBeVisible();
    expect(within(table).getAllByText(c['rotationTasks.priority.normal']).length).toBeGreaterThan(
      0,
    );
  });

  it('links each task to its account, where the new password is registered', async () => {
    tasksApi();
    renderApp('/rotation-tasks');
    const table = await tasksTable();
    const link = await within(table).findByRole('link', { name: 'Correo de soporte' });
    expect(link).toHaveAttribute('href', `/accounts/${MAIL_ACCOUNT.id}/credentials`);
    expect(within(table).getAllByRole('link', { name: INSTAGRAM_ACCOUNT.name })[0]).toHaveAttribute(
      'href',
      `/accounts/${INSTAGRAM_ACCOUNT.id}/credentials`,
    );
    // La tarea se cierra sola: no hay botón para marcarla como hecha.
    expect(screen.queryByRole('button', { name: /hecha|completar|marcar/i })).toBeNull();
  });

  it('labels an overdue task with text and an icon, and not a task within its deadline', async () => {
    const user = userEvent.setup();
    tasksApi({ tasksByView: { pending: [OFFBOARDING], overdue: [OVERDUE] } });
    renderApp('/rotation-tasks');
    const table = await tasksTable();
    await within(table).findByText('Baja de Luis Gómez');
    expect(within(table).queryByText(c['rotationTasks.overdueBadge'])).toBeNull();

    await user.click(screen.getByRole('button', { name: c['rotationTasks.views.overdue'] }));
    const badge = await within(table).findByText(c['rotationTasks.overdueBadge']);
    expect(badge).toBeVisible();
    expect(badge.querySelector('svg')).not.toBeNull();
  });

  it('shows the closing date and the cancelled mark in the completed view only', async () => {
    const user = userEvent.setup();
    tasksApi();
    renderApp('/rotation-tasks');
    const table = await tasksTable();
    await within(table).findByText('Baja de Luis Gómez');
    expect(
      within(table).queryByRole('columnheader', { name: c['rotationTasks.col.closed'] }),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: c['rotationTasks.views.completed'] }));
    expect(
      await within(table).findByRole('columnheader', { name: c['rotationTasks.col.closed'] }),
    ).toBeInTheDocument();
    expect(within(table).getByText(c['rotationTasks.trigger.age_policy'])).toBeVisible();
    expect(within(table).getByText(/28 nov 2026/)).toBeVisible();
    expect(within(table).getByText(c['rotationTasks.cancelled'])).toBeVisible();
    expect(within(table).getByText(c['rotationTasks.noClosedDate'])).toBeVisible();
  });
});

describe('rotation tasks views', () => {
  it('changes the request and the URL with the view, and marks the pressed one', async () => {
    const user = userEvent.setup();
    const api = tasksApi();
    const { router } = renderApp('/rotation-tasks');
    await within(await tasksTable()).findByText('Baja de Luis Gómez');

    const overdue = screen.getByRole('button', { name: c['rotationTasks.views.overdue'] });
    await user.click(overdue);
    await waitFor(() => {
      expect(lastTasksCall(api)?.search.get('view')).toBe('overdue');
    });
    expect(overdue).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: c['rotationTasks.views.pending'] })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(router.state.location.search).toMatchObject({ view: 'overdue' });
    expect(await within(await tasksTable()).findByText('Segundo factor')).toBeVisible();
  });

  it('reads the view and the limit from the URL, and degrades invalid values', async () => {
    const api = tasksApi();
    renderApp('/rotation-tasks?view=completed&limit=50');
    await within(await tasksTable()).findByText('Credencial retirada');
    expect(Object.fromEntries(lastTasksCall(api)?.search ?? [])).toEqual({
      view: 'completed',
      limit: '50',
    });
  });

  it('falls back to the pending view when the URL carries invalid values', async () => {
    const api = tasksApi();
    renderApp('/rotation-tasks?view=bogus&limit=7');
    await within(await tasksTable()).findByText('Baja de Luis Gómez');
    expect(Object.fromEntries(lastTasksCall(api)?.search ?? [])).toEqual({
      view: 'pending',
      limit: '25',
    });
  });

  it('goes back to the first page when the view changes, instead of reusing the old cursor', async () => {
    const user = userEvent.setup();
    const api = tasksApi();
    renderApp('/rotation-tasks');
    await within(await tasksTable()).findByText('Baja de Luis Gómez');
    await user.click(screen.getByRole('button', { name: c['table.next'] }));
    await waitFor(() => {
      expect(lastTasksCall(api)?.search.get('cursor')).toBe('cursor-2');
    });

    await user.click(screen.getByRole('button', { name: c['rotationTasks.views.completed'] }));
    await waitFor(() => {
      expect(lastTasksCall(api)?.search.get('view')).toBe('completed');
    });
    expect(lastTasksCall(api)?.search.has('cursor')).toBe(false);
  });
});

describe('rotation tasks states', () => {
  it.each([
    ['pending', 'rotationTasks.empty.pending.title'],
    ['overdue', 'rotationTasks.empty.overdue.title'],
    ['completed', 'rotationTasks.empty.completed.title'],
  ] as const)('shows a distinct empty state for the %s view', async (view, titleKey) => {
    tasksApi({ tasksByView: {} });
    renderApp(`/rotation-tasks?view=${view}`);
    expect(await screen.findByText(c[titleKey])).toBeVisible();
  });

  it('shows the translated error with retry when the list fails', async () => {
    const user = userEvent.setup();
    let fail = true;
    stubApi({
      'GET /me': jsonResponse(meFixture({ permissions: ['rotation.manage'] })),
      'GET /rotation-tasks': () => {
        if (fail) return problem(403, 'AUTHZ.PERMISSION');
        return jsonResponse({ data: [OFFBOARDING], page: { nextCursor: null, limit: 25 } });
      },
    });
    renderApp('/rotation-tasks');
    expect(await screen.findByText(new RegExp(es.errors['AUTHZ.PERMISSION']))).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: c['actions.retry'] }));
    expect(await within(await tasksTable()).findByText('Baja de Luis Gómez')).toBeInTheDocument();
  });
});

describe('rotation tasks access', () => {
  it('has a menu entry with rotation.manage', async () => {
    tasksApi();
    renderApp('/security');
    await screen.findByRole('link', { name: c['nav.security'] });
    expect(within(sidebar()).getByRole('link', { name: c['nav.rotationTasks'] })).toBeVisible();
  });

  it('hides the menu entry without rotation.manage', async () => {
    tasksApi({ permissions: [] });
    renderApp('/security');
    await screen.findByRole('link', { name: c['nav.security'] });
    expect(within(sidebar()).queryByRole('link', { name: c['nav.rotationTasks'] })).toBeNull();
  });

  it('answers as not found, without asking for tasks, when the route is opened without the permission', async () => {
    const api = tasksApi({ permissions: [] });
    renderApp('/rotation-tasks');
    expect(await screen.findByText(es.errors.NOT_FOUND)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: c['rotationTasks.caption'] })).toBeNull();
    expect(api.callsTo('GET', '/rotation-tasks')).toHaveLength(0);
  });

  it('renders in English too', async () => {
    const en = resources['en-US'].common;
    tasksApi();
    renderApp('/rotation-tasks', 'en-US');
    const table = await screen.findByRole('table', { name: en['rotationTasks.caption'] });
    expect(await within(table).findByText('Offboarding of Luis Gómez')).toBeVisible();
    expect(within(table).getByText(en['rotationTasks.trigger.share_revoked'])).toBeVisible();
  });
});
