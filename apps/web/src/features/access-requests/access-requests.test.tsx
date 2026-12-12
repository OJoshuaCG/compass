import type { AccessRequest, Permission } from '@iam/contracts';
import { loadAccessRequestsCatalog, resources } from '@iam/i18n';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { axeViolations } from '../../test/axe';
import { jsonResponse, meFixture, problem, stubApi } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const es = {
  ...(await loadAccessRequestsCatalog())['es-MX'],
};
const errors = resources['es-MX'].errors;

const PAGE = '/access-requests';
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333331';
const REQUEST_ID = '99999999-9999-4999-8999-999999999991';
const OTHER_REQUEST_ID = '99999999-9999-4999-8999-999999999992';
const PENDING_REQUEST_ID = '99999999-9999-4999-8999-999999999993';
const SELF_ID = '5c9e6f3e-4c1a-4a53-9d9e-6b0f0a1f7a01';
const OTHER_PERSON_ID = '77777777-7777-4777-8777-777777777771';

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
    template,
  );

const MINE_PENDING: AccessRequest = {
  id: REQUEST_ID,
  accountId: ACCOUNT_ID,
  accountName: 'Nómina',
  requesterId: SELF_ID,
  requesterName: 'Ana Pérez',
  level: 'VIEW',
  reason: 'Auditoría trimestral de contenido',
  durationMinutes: 240,
  status: 'pending',
  createdAt: '2026-12-01T12:00:00.000Z',
  decidedAt: null,
  expiresAt: null,
};
const MINE_APPROVED: AccessRequest = {
  ...MINE_PENDING,
  id: OTHER_REQUEST_ID,
  accountName: 'Redes sociales',
  level: 'USE',
  durationMinutes: 60,
  status: 'approved',
  decidedAt: '2026-12-01T13:00:00.000Z',
  expiresAt: '2026-12-01T14:00:00.000Z',
};
const TO_DECIDE: AccessRequest = {
  ...MINE_PENDING,
  id: PENDING_REQUEST_ID,
  accountName: 'Facturación',
  requesterId: OTHER_PERSON_ID,
  requesterName: 'Luis Gómez',
  level: 'EDIT',
  durationMinutes: 480,
  reason: 'Cierre de mes',
};

const cancelLabel = (account: string) => fill(es['action.cancelLabel'], { account });
const approveLabel = (person: string, account: string) =>
  fill(es['action.approveLabel'], { person, account });
const denyLabel = (person: string, account: string) =>
  fill(es['action.denyLabel'], { person, account });

function setup(
  options: {
    permissions?: Permission[];
    mine?: AccessRequest[];
    pending?: AccessRequest[];
    extra?: Record<string, Parameters<typeof stubApi>[0][string]>;
  } = {},
) {
  const { permissions = [], mine = [MINE_PENDING, MINE_APPROVED], pending = [TO_DECIDE] } = options;
  return stubApi({
    'GET /me': jsonResponse(meFixture({ permissions, rank: 1 })),
    'GET /access-requests/mine': jsonResponse({ data: mine }),
    'GET /access-requests/pending': permissions.includes('access_request.approve')
      ? jsonResponse({ data: pending })
      : problem(403, 'AUTHZ.PERMISSION'),
    ...(options.extra ?? {}),
  });
}

const mineLoaded = () => screen.findByRole('cell', { name: /Nómina/ });

async function submitRequest(user: ReturnType<typeof userEvent.setup>) {
  await mineLoaded();
  await user.type(
    screen.getByLabelText(new RegExp(`^${es['request.account']}`)),
    `https://compass.example.com/accounts/${ACCOUNT_ID}`,
  );
  await user.selectOptions(screen.getByLabelText(new RegExp(`^${es['request.level']}`)), 'VIEW');
  await user.selectOptions(screen.getByLabelText(new RegExp(`^${es['request.duration']}`)), '240');
  await user.type(
    screen.getByLabelText(new RegExp(`^${es['request.reason']}`)),
    'Auditoría trimestral de contenido',
  );
  await user.click(screen.getByRole('button', { name: es['request.submit'] }));
}

describe('my requests list', () => {
  it('lists account, level, duration, status with text, date and expiry, without violations', async () => {
    setup();
    const { container } = renderApp(PAGE);
    await mineLoaded();
    const table = screen.getByRole('table', { name: es['mine.caption'] });
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers).toEqual(
      expect.arrayContaining([
        es['col.account'],
        es['col.level'],
        es['col.duration'],
        es['col.status'],
        es['col.createdAt'],
        es['col.expiresAt'],
      ]),
    );
    expect(within(table).getByText(es['status.pending'])).toBeInTheDocument();
    expect(within(table).getByText(es['status.approved'])).toBeInTheDocument();
    expect(within(table).getByText(es['duration.240'])).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('shows an empty state', async () => {
    setup({ mine: [] });
    renderApp(PAGE);
    expect(await screen.findByText(es['mine.empty.title'])).toBeInTheDocument();
  });

  it('shows a translated error when the list fails', async () => {
    setup({ extra: { 'GET /access-requests/mine': problem(403, 'AUTHZ.PERMISSION') } });
    renderApp(PAGE);
    expect(await screen.findByRole('alert')).toHaveTextContent(errors['AUTHZ.PERMISSION']);
  });

  it('offers Cancel only on pending requests', async () => {
    setup();
    renderApp(PAGE);
    await mineLoaded();
    expect(screen.getByRole('button', { name: cancelLabel('Nómina') })).toBeVisible();
    expect(screen.queryByRole('button', { name: cancelLabel('Redes sociales') })).toBeNull();
  });

  it('renders the reason as text and never as HTML', async () => {
    const hostile = '<b id="injected">negrita</b><img src=x onerror=alert(1)>';
    setup({
      permissions: ['access_request.approve'],
      pending: [{ ...TO_DECIDE, reason: hostile }],
    });
    const { container } = renderApp(PAGE);
    expect(await screen.findByText(hostile)).toBeInTheDocument();
    expect(container.querySelector('#injected')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('request access form', () => {
  it('sends the account taken from a pasted link, shows a toast and reloads the list', async () => {
    const user = userEvent.setup();
    const api = setup({ extra: { 'POST /access-requests': jsonResponse(MINE_PENDING, 201) } });
    renderApp(PAGE);
    await submitRequest(user);

    expect(await screen.findByText(es['request.toast'])).toBeInTheDocument();
    const posts = api.callsTo('POST', '/access-requests');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toEqual({
      accountId: ACCOUNT_ID,
      level: 'VIEW',
      reason: 'Auditoría trimestral de contenido',
      durationMinutes: 240,
    });
    expect(posts[0]?.headers.get('Idempotency-Key')).toBeTruthy();
    await waitFor(() => {
      expect(api.callsTo('GET', '/access-requests/mine').length).toBeGreaterThan(1);
    });
    expect(screen.getByLabelText(new RegExp(`^${es['request.reason']}`))).toHaveValue('');
  });

  it('shows the translated API error and keeps what the person typed', async () => {
    const user = userEvent.setup();
    setup({
      extra: { 'POST /access-requests': problem(409, 'ACCESS_REQUEST.ALREADY_PENDING') },
    });
    renderApp(PAGE);
    await submitRequest(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      errors['ACCESS_REQUEST.ALREADY_PENDING'],
    );
    expect(screen.getByLabelText(new RegExp(`^${es['request.reason']}`))).toHaveValue(
      'Auditoría trimestral de contenido',
    );
  });

  it('rejects an unreadable account and a short reason on the client, sending nothing', async () => {
    const user = userEvent.setup();
    const api = setup();
    renderApp(PAGE);
    await mineLoaded();
    await user.type(screen.getByLabelText(new RegExp(`^${es['request.account']}`)), 'Nómina');
    await user.click(screen.getByRole('button', { name: es['request.submit'] }));
    expect(await screen.findByText(es['request.accountInvalid'])).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(new RegExp(`^${es['request.account']}`)), {
      target: { value: ACCOUNT_ID },
    });
    await user.type(screen.getByLabelText(new RegExp(`^${es['request.reason']}`)), 'corto');
    await user.click(screen.getByRole('button', { name: es['request.submit'] }));
    expect(
      await screen.findByText(fill(fill(es['request.reasonInvalid'], { min: 10 }), { max: 500 })),
    ).toBeInTheDocument();
    expect(api.callsTo('POST', '/access-requests')).toHaveLength(0);
  });
});

describe('cancel', () => {
  it('confirms, cancels the request and reloads both lists', async () => {
    const user = userEvent.setup();
    const api = setup({
      permissions: ['access_request.approve'],
      extra: {
        [`POST /access-requests/${REQUEST_ID}/cancel`]: jsonResponse({
          ...MINE_PENDING,
          status: 'cancelled',
        }),
      },
    });
    renderApp(PAGE);
    await mineLoaded();
    await user.click(screen.getByRole('button', { name: cancelLabel('Nómina') }));
    const dialog = await screen.findByRole('dialog', { name: es['cancel.title'] });
    await user.click(within(dialog).getByRole('button', { name: es['cancel.confirm'] }));

    expect(await screen.findByText(es['cancel.toast'])).toBeInTheDocument();
    expect(api.callsTo('POST', `/access-requests/${REQUEST_ID}/cancel`)).toHaveLength(1);
    await waitFor(() => {
      expect(api.callsTo('GET', '/access-requests/mine').length).toBeGreaterThan(1);
      expect(api.callsTo('GET', '/access-requests/pending').length).toBeGreaterThan(1);
    });
  });

  it('shows the API error inside the dialog when the request is no longer pending', async () => {
    const user = userEvent.setup();
    setup({
      extra: {
        [`POST /access-requests/${REQUEST_ID}/cancel`]: problem(409, 'ACCESS_REQUEST.NOT_PENDING'),
      },
    });
    renderApp(PAGE);
    await mineLoaded();
    await user.click(screen.getByRole('button', { name: cancelLabel('Nómina') }));
    const dialog = await screen.findByRole('dialog', { name: es['cancel.title'] });
    await user.click(within(dialog).getByRole('button', { name: es['cancel.confirm'] }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      errors['ACCESS_REQUEST.NOT_PENDING'],
    );
  });
});

describe('pending requests to decide', () => {
  it('is hidden without the permission and never asks for the list', async () => {
    const api = setup();
    renderApp(PAGE);
    await mineLoaded();
    expect(screen.queryByText(es['pending.title'])).toBeNull();
    expect(api.callsTo('GET', '/access-requests/pending')).toHaveLength(0);
  });

  it('is hidden, without an error, when the server answers 403 despite the permission', async () => {
    setup({
      permissions: ['access_request.approve'],
      extra: { 'GET /access-requests/pending': problem(403, 'AUTHZ.PERMISSION') },
    });
    renderApp(PAGE);
    await mineLoaded();
    await waitFor(() => {
      expect(screen.queryByText(es['pending.title'])).toBeNull();
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lists the person, account, level, duration and reason with the permission', async () => {
    setup({ permissions: ['access_request.approve'] });
    const { container } = renderApp(PAGE);
    const table = await screen.findByRole('table', { name: es['pending.caption'] });
    expect(await within(table).findByText('Luis Gómez')).toBeInTheDocument();
    expect(within(table).getByText('Facturación')).toBeInTheDocument();
    expect(within(table).getByText(es['level.EDIT'])).toBeInTheDocument();
    expect(within(table).getByText(es['duration.480'])).toBeInTheDocument();
    expect(within(table).getByText('Cierre de mes')).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('shows an empty state', async () => {
    setup({ permissions: ['access_request.approve'], pending: [] });
    renderApp(PAGE);
    expect(await screen.findByText(es['pending.empty.title'])).toBeInTheDocument();
  });

  it.each([
    ['approve', approveLabel, 'approve.title', 'approve.confirm', 'approve.toast'],
    ['deny', denyLabel, 'deny.title', 'deny.confirm', 'deny.toast'],
  ] as const)(
    '%s asks for confirmation, posts and reloads both lists',
    async (decision, label, title, confirm, toast) => {
      const user = userEvent.setup();
      const api = setup({
        permissions: ['access_request.approve'],
        extra: {
          [`POST /access-requests/${PENDING_REQUEST_ID}/${decision}`]: jsonResponse({
            ...TO_DECIDE,
            status: decision === 'approve' ? 'approved' : 'denied',
          }),
        },
      });
      renderApp(PAGE);
      await user.click(
        await screen.findByRole('button', { name: label('Luis Gómez', 'Facturación') }),
      );
      const dialog = await screen.findByRole('dialog', { name: es[title] });
      expect(
        api.callsTo('POST', `/access-requests/${PENDING_REQUEST_ID}/${decision}`),
      ).toHaveLength(0);
      await user.click(within(dialog).getByRole('button', { name: es[confirm] }));

      expect(await screen.findByText(es[toast])).toBeInTheDocument();
      expect(
        api.callsTo('POST', `/access-requests/${PENDING_REQUEST_ID}/${decision}`),
      ).toHaveLength(1);
      await waitFor(() => {
        expect(api.callsTo('GET', '/access-requests/mine').length).toBeGreaterThan(1);
        expect(api.callsTo('GET', '/access-requests/pending').length).toBeGreaterThan(1);
      });
    },
  );

  it('shows the translated error when the decision is refused', async () => {
    const user = userEvent.setup();
    setup({
      permissions: ['access_request.approve'],
      extra: {
        [`POST /access-requests/${PENDING_REQUEST_ID}/approve`]: problem(
          403,
          'ACCESS_REQUEST.SELF_DECISION',
        ),
      },
    });
    renderApp(PAGE);
    await user.click(
      await screen.findByRole('button', { name: approveLabel('Luis Gómez', 'Facturación') }),
    );
    const dialog = await screen.findByRole('dialog', { name: es['approve.title'] });
    await user.click(within(dialog).getByRole('button', { name: es['approve.confirm'] }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      errors['ACCESS_REQUEST.SELF_DECISION'],
    );
  });
});

describe('navigation', () => {
  it('is reachable from the side menu', async () => {
    const user = userEvent.setup();
    setup();
    const { router } = renderApp('/');
    await user.click(
      await screen.findByRole('link', { name: resources['es-MX'].common['nav.accessRequests'] }),
    );
    await mineLoaded();
    expect(router.state.location.pathname).toBe(PAGE);
  });
});
