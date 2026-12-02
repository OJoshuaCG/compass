import type { AccountListItem, Credential, Permission, Platform } from '@iam/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { axeViolations } from '../../test/axe';
import { jsonResponse, meFixture, noContent, problem, stubApi } from '../../test/fake-api';
import { es, field } from '../../test/helpers';
import { renderApp } from '../../test/render-app';

const PLATFORM_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PLATFORM_ID = '11111111-1111-4111-8111-222222222222';
const MANAGED_ID = '22222222-2222-4222-8222-222222222221';
const EDITABLE_ID = '22222222-2222-4222-8222-222222222222';
const VIEWABLE_ID = '22222222-2222-4222-8222-222222222223';
const NEW_ID = '22222222-2222-4222-8222-222222222224';

const PLATFORMS: Platform[] = [
  {
    id: PLATFORM_ID,
    name: 'GitHub',
    slug: 'github',
    loginUrl: null,
    supportsTotp: true,
    isGlobal: true,
  },
  {
    id: OTHER_PLATFORM_ID,
    name: 'Bancos MX',
    slug: 'bancos-mx',
    loginUrl: null,
    supportsTotp: false,
    isGlobal: false,
  },
];

const accountFixture = (overrides: Partial<AccountListItem>): AccountListItem => ({
  id: MANAGED_ID,
  platformId: PLATFORM_ID,
  displayName: 'Nómina',
  handle: 'rh@example.com',
  ownerGroupId: null,
  tags: ['rh'],
  status: 'active',
  myLevel: 'MANAGE',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastChangedAt: null,
  passwordAge: 'none',
  ...overrides,
});

const MANAGED = accountFixture({});
const EDITABLE = accountFixture({
  id: EDITABLE_ID,
  displayName: 'Marketing',
  platformId: OTHER_PLATFORM_ID,
  handle: null,
  tags: [],
  myLevel: 'EDIT',
});
const VIEWABLE = accountFixture({
  id: VIEWABLE_ID,
  displayName: 'Soporte',
  handle: null,
  tags: [],
  myLevel: 'VIEW',
});

const ALL_ACCOUNT_PERMISSIONS: Permission[] = [
  'account.create',
  'account.update',
  'account.archive',
];

const page = (data: AccountListItem[]) =>
  jsonResponse({ data, page: { nextCursor: null, limit: 25 } });
const withName = (template: string, name: string) => template.replace('{{name}}', name);
const editLabel = (name: string) => withName(es.accounts['action.editLabel'], name);
const archiveLabel = (name: string) => withName(es.accounts['action.archiveLabel'], name);
const accountsCalls = (api: ReturnType<typeof stubApi>) => api.callsTo('GET', '/accounts');

function setup(
  extra: Record<string, Parameters<typeof stubApi>[0][string]> = {},
  permissions: Permission[] = ALL_ACCOUNT_PERMISSIONS,
) {
  return stubApi({
    'GET /me': jsonResponse(meFixture({ permissions, rank: 1 })),
    'GET /accounts': page([MANAGED, EDITABLE, VIEWABLE]),
    'GET /platforms': jsonResponse({ data: PLATFORMS }),
    'GET /account-views': jsonResponse({ data: [] }),
    ...extra,
  });
}

/** La tabla se pinta ya en su estado de carga: se espera a que lleguen las filas. */
const rowsLoaded = () => screen.findByText('Nómina');

describe('accounts navigation', () => {
  it('shows the nav link to every active member and reaches the screen', async () => {
    // `GET /accounts` solo exige ser miembro activo: no hay permiso del catálogo que lo condicione.
    setup({}, []);
    const user = userEvent.setup();
    const { router } = renderApp('/');
    await user.click(await screen.findByRole('link', { name: es.common['nav.accounts'] }));
    await rowsLoaded();
    expect(router.state.location.pathname).toBe('/accounts');
  });
});

describe('accounts platform logos', () => {
  it('draws the logo of a global platform and letters for an organization one, even with a brand slug', async () => {
    setup({
      'GET /platforms': jsonResponse({
        data: [
          { ...PLATFORMS[0], name: 'Instagram', slug: 'instagram' },
          // Una plataforma propia no toma el logotipo de una marca real aunque repita su slug.
          { ...PLATFORMS[1], name: 'Insta interna', slug: 'instagram' },
        ],
      }),
    });
    renderApp('/accounts');
    await rowsLoaded();
    const table = screen.getByRole('table', { name: es.accounts.caption });
    const globalRow = within(table).getByRole('row', { name: /Nómina/ });
    const orgRow = within(table).getByRole('row', { name: /Marketing/ });
    expect(globalRow.querySelector('svg[fill="currentColor"] path')).not.toBeNull();
    expect(orgRow.querySelector('svg[fill="currentColor"] path')).toBeNull();
    expect(orgRow).toHaveTextContent('IN');
  });
});

describe('accounts table', () => {
  it('lists name, platform, own level as text and status, without violations', async () => {
    setup();
    const { container } = renderApp('/accounts');
    await rowsLoaded();
    const table = screen.getByRole('table', { name: es.accounts.caption });
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers).toEqual(
      expect.arrayContaining([
        es.accounts['col.name'],
        es.accounts['col.platform'],
        es.accounts['col.level'],
        es.accounts['col.status'],
      ]),
    );
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(4);
    const managed = within(rows[1] as HTMLElement);
    expect(await managed.findByRole('cell', { name: 'GitHub' })).toBeInTheDocument();
    expect(managed.getByText(es.accounts['level.MANAGE'])).toBeInTheDocument();
    expect(managed.getByText(es.accounts['status.active'])).toBeInTheDocument();
    const editable = within(rows[2] as HTMLElement);
    expect(editable.getByRole('cell', { name: 'Bancos MX' })).toBeInTheDocument();
    expect(editable.getByText(es.accounts['level.EDIT'])).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('shows an empty state and a translated error with Retry', async () => {
    const user = userEvent.setup();
    let mode: 'empty' | 'fail' = 'fail';
    setup({ 'GET /accounts': () => (mode === 'fail' ? problem(500, 'INTERNAL') : page([])) });
    renderApp('/accounts');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(es.errors.INTERNAL);
    mode = 'empty';
    await user.click(within(alert).getByRole('button', { name: es.common['actions.retry'] }));
    expect(await screen.findByText(es.accounts['empty.title'])).toBeInTheDocument();
  });

  it('offers Edit and Archive according to permission AND the level of each row', async () => {
    setup();
    renderApp('/accounts');
    await rowsLoaded();
    // MANAGE: las dos acciones. EDIT: solo editar. VIEW: ninguna.
    expect(screen.getByRole('button', { name: editLabel('Nómina') })).toBeVisible();
    expect(screen.getByRole('button', { name: archiveLabel('Nómina') })).toBeVisible();
    expect(screen.getByRole('button', { name: editLabel('Marketing') })).toBeVisible();
    expect(screen.queryByRole('button', { name: archiveLabel('Marketing') })).toBeNull();
    expect(screen.queryByRole('button', { name: editLabel('Soporte') })).toBeNull();
    expect(screen.queryByRole('button', { name: archiveLabel('Soporte') })).toBeNull();
  });

  it('hides every action and the create button without account permissions', async () => {
    setup({}, []);
    renderApp('/accounts');
    await rowsLoaded();
    expect(screen.queryByRole('button', { name: es.accounts['create.open'] })).toBeNull();
    expect(screen.queryByRole('button', { name: editLabel('Nómina') })).toBeNull();
    expect(screen.queryByRole('button', { name: archiveLabel('Nómina') })).toBeNull();
  });
});

describe('inventory', () => {
  const INVENTORY_ACCOUNT = accountFixture({
    id: '22222222-2222-4222-8222-222222222225',
    displayName: 'Tesorería',
    tags: ['finanzas'],
    myLevel: null,
    passwordAge: 'unknown',
  });

  it('hides the inventory tab without vault.inventory.read and never requests it', async () => {
    const api = setup();
    renderApp('/accounts');
    await rowsLoaded();
    expect(screen.queryByRole('tab', { name: es.accounts['tabs.inventory'] })).toBeNull();
    expect(api.callsTo('GET', '/accounts/inventory')).toHaveLength(0);
    expect(api.callsTo('GET', '/accounts/inventory/tags')).toHaveLength(0);
  });

  it('shows the inventory with metadata only: no level, no link to the detail and no actions', async () => {
    const user = userEvent.setup();
    const api = setup(
      {
        'GET /accounts/inventory': page([INVENTORY_ACCOUNT]),
        'GET /accounts/inventory/tags': jsonResponse({ data: ['finanzas'] }),
      },
      [...ALL_ACCOUNT_PERMISSIONS, 'vault.inventory.read'],
    );
    const { container } = renderApp('/accounts');
    await rowsLoaded();
    await user.click(screen.getByRole('tab', { name: es.accounts['tabs.inventory'] }));
    const table = await screen.findByRole('table', { name: es.accounts['inventory.caption'] });
    await within(table).findByText('Tesorería');
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers).not.toContain(es.accounts['col.level']);
    // Ver la cuenta en el inventario no da acceso: su nombre no enlaza al detalle.
    expect(within(table).queryByRole('link', { name: 'Tesorería' })).toBeNull();
    expect(screen.queryByRole('button', { name: editLabel('Tesorería') })).toBeNull();
    expect(screen.queryByRole('button', { name: archiveLabel('Tesorería') })).toBeNull();
    expect(screen.queryByRole('group', { name: es.accounts['filter.label'] })).toBeNull();
    expect(await screen.findByRole('option', { name: 'finanzas' })).toBeInTheDocument();
    const [call] = api.callsTo('GET', '/accounts/inventory');
    // El servidor rechaza `filter` en el inventario: la pantalla nunca lo envía.
    expect(call?.search.has('filter')).toBe(false);
    expect(await axeViolations(container)).toEqual([]);
  });

  describe('emergency access (COD-14)', () => {
    const emergencyUrl = `POST /accounts/${INVENTORY_ACCOUNT.id}/emergency-access`;
    const REASON = 'Cliente reporta cuenta bloqueada; el responsable está fuera de oficina';
    const menuLabel = es.accounts['action.menuLabel'].replace('{{name}}', 'Tesorería');

    /** El menú se descarga de forma diferida: antes llega un botón deshabilitado con el mismo nombre (otro nodo). */
    const readyMenuButton = () =>
      waitFor(() => {
        const button = screen.getByRole('button', { name: menuLabel });
        expect(button).toBeEnabled();
        return button;
      });

    async function openInventory(
      user: ReturnType<typeof userEvent.setup>,
      extra = {},
      permissions: Permission[] = [],
    ) {
      const api = setup(
        {
          'GET /accounts/inventory': page([INVENTORY_ACCOUNT]),
          'GET /accounts/inventory/tags': jsonResponse({ data: [] }),
          ...extra,
        },
        [...ALL_ACCOUNT_PERMISSIONS, 'vault.inventory.read', ...permissions],
      );
      renderApp('/accounts');
      await rowsLoaded();
      await user.click(screen.getByRole('tab', { name: es.accounts['tabs.inventory'] }));
      const table = await screen.findByRole('table', { name: es.accounts['inventory.caption'] });
      await within(table).findByText('Tesorería');
      return api;
    }

    it('offers the action only with vault.emergency_access', async () => {
      const user = userEvent.setup();
      await openInventory(user);

      expect(screen.queryByRole('button', { name: menuLabel })).toBeNull();
    });

    it('asks for a reason of at least 10 characters before calling the server', async () => {
      const user = userEvent.setup();
      const api = await openInventory(
        user,
        { [emergencyUrl]: jsonResponse({ expiresAt: '2026-03-04T17:00:00.000Z' }) },
        ['vault.emergency_access'],
      );
      await user.click(await readyMenuButton());
      await user.click(
        await screen.findByRole('menuitem', { name: es.accounts['action.emergencyAccess'] }),
      );
      const dialog = await screen.findByRole('dialog', {
        name: es.accounts['emergency.title'].replace('{{name}}', 'Tesorería'),
      });
      expect(await axeViolations(dialog)).toEqual([]);

      await user.click(
        within(dialog).getByRole('button', { name: es.accounts['emergency.submit'] }),
      );
      await user.type(
        within(dialog).getByRole('textbox', {
          name: new RegExp(es.accounts['emergency.reason.label']),
        }),
        'corto',
      );
      await user.click(
        within(dialog).getByRole('button', { name: es.accounts['emergency.submit'] }),
      );

      expect(
        api.callsTo('POST', `/accounts/${INVENTORY_ACCOUNT.id}/emergency-access`),
      ).toHaveLength(0);
    });

    it('sends the trimmed reason once and shows when the access ends', async () => {
      const user = userEvent.setup();
      const api = await openInventory(
        user,
        { [emergencyUrl]: jsonResponse({ expiresAt: '2026-03-04T17:00:00.000Z' }) },
        ['vault.emergency_access'],
      );
      await user.click(await readyMenuButton());
      await user.click(
        await screen.findByRole('menuitem', { name: es.accounts['action.emergencyAccess'] }),
      );
      const dialog = await screen.findByRole('dialog');

      await user.type(
        within(dialog).getByRole('textbox', {
          name: new RegExp(es.accounts['emergency.reason.label']),
        }),
        `  ${REASON}  `,
      );
      await user.click(
        within(dialog).getByRole('button', { name: es.accounts['emergency.submit'] }),
      );

      await waitFor(() => {
        expect(
          api.callsTo('POST', `/accounts/${INVENTORY_ACCOUNT.id}/emergency-access`),
        ).toHaveLength(1);
      });
      expect(
        api.callsTo('POST', `/accounts/${INVENTORY_ACCOUNT.id}/emergency-access`)[0]?.body,
      ).toEqual({ reason: REASON });
      expect(
        await screen.findByText(/Tienes acceso de emergencia a «Tesorería» hasta/),
      ).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    });

    it('keeps the dialog open with the translated error when the server refuses', async () => {
      const user = userEvent.setup();
      await openInventory(user, { [emergencyUrl]: problem(409, 'SHARE.ALREADY_EXISTS') }, [
        'vault.emergency_access',
      ]);
      await user.click(await readyMenuButton());
      await user.click(
        await screen.findByRole('menuitem', { name: es.accounts['action.emergencyAccess'] }),
      );
      const dialog = await screen.findByRole('dialog');

      await user.type(
        within(dialog).getByRole('textbox', {
          name: new RegExp(es.accounts['emergency.reason.label']),
        }),
        REASON,
      );
      await user.click(
        within(dialog).getByRole('button', { name: es.accounts['emergency.submit'] }),
      );

      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        es.errors['SHARE.ALREADY_EXISTS'],
      );
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  });

  it('shows a permission-denied error from the server in the inventory', async () => {
    const user = userEvent.setup();
    setup({ 'GET /accounts/inventory': problem(403, 'AUTHZ.PERMISSION') }, [
      'vault.inventory.read',
    ]);
    renderApp('/accounts');
    await rowsLoaded();
    await user.click(screen.getByRole('tab', { name: es.accounts['tabs.inventory'] }));
    expect(await screen.findByRole('alert')).toHaveTextContent(es.errors['AUTHZ.PERMISSION']);
  });
});

describe('create account', () => {
  async function openCreate(user: ReturnType<typeof userEvent.setup>) {
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: es.accounts['create.open'] }));
    const dialog = await screen.findByRole('dialog', { name: es.accounts['create.title'] });
    // El selector se llena cuando llega el catálogo de plataformas.
    await within(dialog).findByRole('option', { name: 'GitHub' });
    return dialog;
  }

  it('sends the chosen data with an idempotency key, then refreshes the list', async () => {
    const user = userEvent.setup();
    let created = false;
    const api = setup({
      'GET /accounts': () => page(created ? [MANAGED, EDITABLE, VIEWABLE] : [MANAGED]),
      'POST /accounts': () => {
        created = true;
        return jsonResponse(accountFixture({ id: NEW_ID, displayName: 'Contabilidad' }), 201);
      },
    });
    renderApp('/accounts');
    const dialog = await openCreate(user);
    expect(await axeViolations(dialog)).toEqual([]);

    await user.selectOptions(field(es.accounts['create.platform']), PLATFORM_ID);
    await user.type(field(es.accounts['form.name']), 'Contabilidad');
    await user.type(field(es.accounts['form.handle']), 'conta@example.com');
    await user.type(field(es.accounts['form.tags']), 'finanzas, mensual');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['create.submit'] }));

    expect(
      await screen.findByText(withName(es.accounts['create.toast'], 'Contabilidad')),
    ).toBeInTheDocument();
    const call = api.callsTo('POST', '/accounts')[0];
    expect(call?.body).toEqual({
      platformId: PLATFORM_ID,
      displayName: 'Contabilidad',
      handle: 'conta@example.com',
      tags: ['finanzas', 'mensual'],
    });
    expect(call?.headers.get('Idempotency-Key')).toBeTruthy();
    expect(call?.headers.get('X-Requested-With')).toBe('XMLHttpRequest');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByText('Marketing')).toBeInTheDocument();
    });
  });

  it('requires a platform and a name, and sends nothing', async () => {
    const user = userEvent.setup();
    const api = setup();
    renderApp('/accounts');
    const dialog = await openCreate(user);
    await user.click(within(dialog).getByRole('button', { name: es.accounts['create.submit'] }));
    const alerts = await within(dialog).findAllByRole('alert');
    expect(alerts.map((alert) => alert.textContent)).toEqual([
      es.common['validation.required'],
      es.common['validation.required'],
    ]);
    expect(api.callsTo('POST', '/accounts')).toHaveLength(0);
    expect(await axeViolations(dialog)).toEqual([]);
  });

  it('maps a 422 to the platform field and keeps the dialog open', async () => {
    const user = userEvent.setup();
    setup({ 'POST /accounts': problem(422, 'ACCOUNT.PLATFORM_INVALID') });
    renderApp('/accounts');
    const dialog = await openCreate(user);
    await user.selectOptions(field(es.accounts['create.platform']), PLATFORM_ID);
    await user.type(field(es.accounts['form.name']), 'Contabilidad');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['create.submit'] }));
    await waitFor(() => {
      expect(field(es.accounts['create.platform'])).toHaveAttribute('aria-invalid', 'true');
    });
    expect(within(dialog).getByText(es.errors['ACCOUNT.PLATFORM_INVALID'])).toBeVisible();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('maps field errors of a 422 validation response to their fields', async () => {
    const user = userEvent.setup();
    setup({
      'POST /accounts': problem(422, 'VALIDATION.FAILED', {
        errors: [{ field: 'displayName', code: 'too_big' }],
      }),
    });
    renderApp('/accounts');
    const dialog = await openCreate(user);
    await user.selectOptions(field(es.accounts['create.platform']), PLATFORM_ID);
    await user.type(field(es.accounts['form.name']), 'Contabilidad');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['create.submit'] }));
    await waitFor(() => {
      expect(field(es.accounts['form.name'])).toHaveAttribute('aria-invalid', 'true');
    });
    expect(within(dialog).getByText(es.errors['VALIDATION.FAILED'])).toBeVisible();
  });

  it('shows a 403 in the dialog without retrying', async () => {
    const user = userEvent.setup();
    const api = setup({ 'POST /accounts': problem(403, 'AUTHZ.PERMISSION') });
    renderApp('/accounts');
    const dialog = await openCreate(user);
    await user.selectOptions(field(es.accounts['create.platform']), PLATFORM_ID);
    await user.type(field(es.accounts['form.name']), 'Contabilidad');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['create.submit'] }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      es.errors['AUTHZ.PERMISSION'],
    );
    expect(api.callsTo('POST', '/accounts')).toHaveLength(1);
  });

  it('disables the submit button during a 429 and shows the wait time', async () => {
    const user = userEvent.setup();
    setup({
      'POST /accounts': problem(429, 'RATE_LIMITED', { headers: { 'Retry-After': '7' } }),
    });
    renderApp('/accounts');
    const dialog = await openCreate(user);
    await user.selectOptions(field(es.accounts['create.platform']), PLATFORM_ID);
    await user.type(field(es.accounts['form.name']), 'Contabilidad');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['create.submit'] }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(es.errors.RATE_LIMITED);
    expect(
      within(dialog).getByRole('button', { name: es.accounts['create.submit'] }),
    ).toBeDisabled();
  });

  it('shows a generic error with the request id on a 5xx', async () => {
    const user = userEvent.setup();
    setup({ 'POST /accounts': problem(500, 'INTERNAL') });
    renderApp('/accounts');
    const dialog = await openCreate(user);
    await user.selectOptions(field(es.accounts['create.platform']), PLATFORM_ID);
    await user.type(field(es.accounts['form.name']), 'Contabilidad');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['create.submit'] }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(es.errors.INTERNAL);
    expect(alert).toHaveTextContent('req-test-1');
  });
});

describe('edit account', () => {
  const editTitle = (name: string) => withName(es.accounts['edit.title'], name);

  async function openEdit(user: ReturnType<typeof userEvent.setup>) {
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: editLabel('Nómina') }));
    return screen.findByRole('dialog', { name: editTitle('Nómina') });
  }

  it('opens with the current values and sends only the fields that changed', async () => {
    const user = userEvent.setup();
    let updated = false;
    const api = setup({
      'GET /accounts': () =>
        page([updated ? { ...MANAGED, displayName: 'Nómina 2' } : MANAGED, EDITABLE]),
      [`PATCH /accounts/${MANAGED_ID}`]: () => {
        updated = true;
        return jsonResponse({ ...MANAGED, displayName: 'Nómina 2' });
      },
    });
    renderApp('/accounts');
    const dialog = await openEdit(user);
    expect(field(es.accounts['form.name'])).toHaveValue('Nómina');
    expect(field(es.accounts['form.handle'])).toHaveValue('rh@example.com');
    expect(field(es.accounts['form.tags'])).toHaveValue('rh');
    expect(await axeViolations(dialog)).toEqual([]);

    await user.clear(field(es.accounts['form.name']));
    await user.type(field(es.accounts['form.name']), 'Nómina 2');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['edit.submit'] }));

    expect(
      await screen.findByText(withName(es.accounts['edit.toast'], 'Nómina 2')),
    ).toBeInTheDocument();
    const call = api.callsTo('PATCH', `/accounts/${MANAGED_ID}`)[0];
    expect(call?.body).toEqual({ displayName: 'Nómina 2' });
    expect(call?.headers.get('Idempotency-Key')).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByText('Nómina 2')).toBeInTheDocument();
    });
  });

  it('clears the handle with null', async () => {
    const user = userEvent.setup();
    const api = setup({
      [`PATCH /accounts/${MANAGED_ID}`]: jsonResponse({ ...MANAGED, handle: null }),
    });
    renderApp('/accounts');
    const dialog = await openEdit(user);
    await user.clear(field(es.accounts['form.handle']));
    await user.click(within(dialog).getByRole('button', { name: es.accounts['edit.submit'] }));
    await waitFor(() => {
      expect(api.callsTo('PATCH', `/accounts/${MANAGED_ID}`)).toHaveLength(1);
    });
    expect(api.callsTo('PATCH', `/accounts/${MANAGED_ID}`)[0]?.body).toEqual({ handle: null });
  });

  it('closes without a request when nothing changed', async () => {
    const user = userEvent.setup();
    const api = setup({ [`PATCH /accounts/${MANAGED_ID}`]: jsonResponse(MANAGED) });
    renderApp('/accounts');
    const dialog = await openEdit(user);
    await user.click(within(dialog).getByRole('button', { name: es.accounts['edit.submit'] }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(api.callsTo('PATCH', `/accounts/${MANAGED_ID}`)).toHaveLength(0);
  });

  it('cancelling sends nothing', async () => {
    const user = userEvent.setup();
    const api = setup({ [`PATCH /accounts/${MANAGED_ID}`]: jsonResponse(MANAGED) });
    renderApp('/accounts');
    const dialog = await openEdit(user);
    await user.click(within(dialog).getByRole('button', { name: es.common['actions.cancel'] }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(api.callsTo('PATCH', `/accounts/${MANAGED_ID}`)).toHaveLength(0);
  });

  it('requires a name and sends nothing', async () => {
    const user = userEvent.setup();
    const api = setup({ [`PATCH /accounts/${MANAGED_ID}`]: jsonResponse(MANAGED) });
    renderApp('/accounts');
    const dialog = await openEdit(user);
    await user.clear(field(es.accounts['form.name']));
    await user.click(within(dialog).getByRole('button', { name: es.accounts['edit.submit'] }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      es.common['validation.required'],
    );
    expect(api.callsTo('PATCH', `/accounts/${MANAGED_ID}`)).toHaveLength(0);
  });

  it('shows AUTHZ.SHARE (403) in the dialog', async () => {
    const user = userEvent.setup();
    setup({ [`PATCH /accounts/${MANAGED_ID}`]: problem(403, 'AUTHZ.SHARE') });
    renderApp('/accounts');
    const dialog = await openEdit(user);
    await user.type(field(es.accounts['form.tags']), ', extra');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['edit.submit'] }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(es.errors['AUTHZ.SHARE']);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('offers to reload on a 409 conflict', async () => {
    const user = userEvent.setup();
    const api = setup({ [`PATCH /accounts/${MANAGED_ID}`]: problem(409, 'ACCOUNT.ARCHIVED') });
    renderApp('/accounts');
    const dialog = await openEdit(user);
    await user.type(field(es.accounts['form.tags']), ', extra');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['edit.submit'] }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      es.errors['ACCOUNT.ARCHIVED'],
    );
    const before = accountsCalls(api).length;
    await user.click(within(dialog).getByRole('button', { name: es.accounts['edit.reload'] }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(accountsCalls(api).length).toBeGreaterThan(before);
    });
  });

  it('maps a 422 to the field', async () => {
    const user = userEvent.setup();
    setup({
      [`PATCH /accounts/${MANAGED_ID}`]: problem(422, 'VALIDATION.FAILED', {
        errors: [{ field: 'handle', code: 'too_big' }],
      }),
    });
    renderApp('/accounts');
    const dialog = await openEdit(user);
    await user.type(field(es.accounts['form.handle']), 'x');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['edit.submit'] }));
    await waitFor(() => {
      expect(field(es.accounts['form.handle'])).toHaveAttribute('aria-invalid', 'true');
    });
  });

  it('disables the submit button during a 429', async () => {
    const user = userEvent.setup();
    setup({
      [`PATCH /accounts/${MANAGED_ID}`]: problem(429, 'RATE_LIMITED', {
        headers: { 'Retry-After': '7' },
      }),
    });
    renderApp('/accounts');
    const dialog = await openEdit(user);
    await user.type(field(es.accounts['form.tags']), ', extra');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['edit.submit'] }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(es.errors.RATE_LIMITED);
    expect(within(dialog).getByRole('button', { name: es.accounts['edit.submit'] })).toBeDisabled();
  });
});

describe('archive account', () => {
  async function openArchive(user: ReturnType<typeof userEvent.setup>) {
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: archiveLabel('Nómina') }));
    return screen.findByRole('dialog', {
      name: withName(es.accounts['archive.title'], 'Nómina'),
    });
  }

  it('asks for confirmation, archives only that account and refetches the list', async () => {
    const user = userEvent.setup();
    let archived = false;
    const api = setup({
      'GET /accounts': () => page(archived ? [EDITABLE] : [MANAGED, EDITABLE]),
      [`POST /accounts/${MANAGED_ID}/archive`]: () => {
        archived = true;
        return noContent();
      },
    });
    renderApp('/accounts');
    const dialog = await openArchive(user);
    expect(await axeViolations(dialog)).toEqual([]);
    expect(api.callsTo('POST', `/accounts/${MANAGED_ID}/archive`)).toHaveLength(0);
    const before = accountsCalls(api).length;

    await user.click(within(dialog).getByRole('button', { name: es.accounts['archive.confirm'] }));

    expect(
      await screen.findByText(withName(es.accounts['archive.toast'], 'Nómina')),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(accountsCalls(api).length).toBeGreaterThan(before);
      expect(screen.queryByText('Nómina')).toBeNull();
    });
  });

  it('cancelling sends nothing', async () => {
    const user = userEvent.setup();
    const api = setup({ [`POST /accounts/${MANAGED_ID}/archive`]: noContent() });
    renderApp('/accounts');
    const dialog = await openArchive(user);
    await user.click(within(dialog).getByRole('button', { name: es.common['actions.cancel'] }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(api.callsTo('POST', `/accounts/${MANAGED_ID}/archive`)).toHaveLength(0);
  });

  it('shows AUTHZ.SHARE (403) inside the dialog and keeps it open', async () => {
    const user = userEvent.setup();
    setup({ [`POST /accounts/${MANAGED_ID}/archive`]: problem(403, 'AUTHZ.SHARE') });
    renderApp('/accounts');
    const dialog = await openArchive(user);
    await user.click(within(dialog).getByRole('button', { name: es.accounts['archive.confirm'] }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(es.errors['AUTHZ.SHARE']);
  });

  it('shows a 409 inside the dialog', async () => {
    const user = userEvent.setup();
    setup({ [`POST /accounts/${MANAGED_ID}/archive`]: problem(409, 'ACCOUNT.ARCHIVED') });
    renderApp('/accounts');
    const dialog = await openArchive(user);
    await user.click(within(dialog).getByRole('button', { name: es.accounts['archive.confirm'] }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      es.errors['ACCOUNT.ARCHIVED'],
    );
  });

  it('treats a 404 (already gone) as archived and refreshes', async () => {
    const user = userEvent.setup();
    const api = setup({ [`POST /accounts/${MANAGED_ID}/archive`]: problem(404, 'NOT_FOUND') });
    renderApp('/accounts');
    await rowsLoaded();
    const before = accountsCalls(api).length;
    const dialog = await openArchive(user);
    await user.click(within(dialog).getByRole('button', { name: es.accounts['archive.confirm'] }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(accountsCalls(api).length).toBeGreaterThan(before);
    });
  });

  it('shows the wait time on a 429', async () => {
    const user = userEvent.setup();
    setup({
      [`POST /accounts/${MANAGED_ID}/archive`]: problem(429, 'RATE_LIMITED', {
        headers: { 'Retry-After': '7' },
      }),
    });
    renderApp('/accounts');
    const dialog = await openArchive(user);
    await user.click(within(dialog).getByRole('button', { name: es.accounts['archive.confirm'] }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(es.errors.RATE_LIMITED);
  });
});

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

describe('password age indicator', () => {
  it('shows a text label per state (never only color) and a neutral one without credentials', async () => {
    setup({
      'GET /accounts': page([
        accountFixture({ passwordAge: 'fresh', lastChangedAt: daysAgo(10) }),
        accountFixture({
          id: EDITABLE_ID,
          displayName: 'Marketing',
          passwordAge: 'aging',
          lastChangedAt: daysAgo(75),
        }),
        accountFixture({
          id: VIEWABLE_ID,
          displayName: 'Soporte',
          passwordAge: 'stale',
          lastChangedAt: daysAgo(200),
        }),
        accountFixture({ id: NEW_ID, displayName: 'Sin claves', passwordAge: 'none' }),
      ]),
    });
    const { container } = renderApp('/accounts');
    await rowsLoaded();
    expect(screen.getByText(es.accounts['passwordAge.fresh'])).toBeInTheDocument();
    expect(screen.getByText(es.accounts['passwordAge.aging'])).toBeInTheDocument();
    expect(screen.getByText(es.accounts['passwordAge.stale'])).toBeInTheDocument();
    expect(screen.getByText(es.accounts['passwordAge.none'])).toBeInTheDocument();
    // La fecha relativa acompaña al estado y la exacta va en el detalle (title).
    expect(screen.getByText(/hace 10 días/)).toBeInTheDocument();
    expect(screen.getByText(/hace 6 meses/)).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('account search and quick filters', () => {
  it('sends the typed text once the user stops typing, and clears it', async () => {
    const user = userEvent.setup();
    const api = setup();
    renderApp('/accounts');
    await rowsLoaded();
    await user.type(screen.getByRole('searchbox', { name: es.accounts['search.label'] }), 'nómina');
    await waitFor(() => {
      expect(accountsCalls(api).at(-1)?.search.get('q')).toBe('nómina');
    });
    await user.click(screen.getByRole('button', { name: es.common['search.clear'] }));
    await waitFor(() => {
      expect(accountsCalls(api).at(-1)?.search.has('q')).toBe(false);
    });
  });

  it('applies a quick filter as a pressed chip and returns to all', async () => {
    const user = userEvent.setup();
    const api = setup();
    renderApp('/accounts');
    await rowsLoaded();
    const group = screen.getByRole('group', { name: es.accounts['filter.label'] });
    const all = within(group).getByRole('button', { name: es.accounts['filter.all'] });
    const review = within(group).getByRole('button', { name: es.accounts['filter.review'] });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    await user.click(review);
    await waitFor(() => {
      expect(accountsCalls(api).at(-1)?.search.get('filter')).toBe('review');
    });
    expect(review).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(group).getByRole('button', { name: es.accounts['filter.no2fa'] }));
    await waitFor(() => {
      expect(accountsCalls(api).at(-1)?.search.get('filter')).toBe('no-2fa');
    });
    await user.click(all);
    await waitFor(() => {
      expect(accountsCalls(api).at(-1)?.search.has('filter')).toBe(false);
    });
  });
});

describe('account tags', () => {
  const TAGS = jsonResponse({ data: ['finanzas', 'Marca MX', 'rh'] });
  const tagFilter = () => screen.getByRole('combobox', { name: es.accounts['filter.tagLabel'] });
  const addTagLabel = (tag: string) =>
    es.accounts['form.tagsSuggestionAdd'].replace('{{tag}}', tag);

  it('shows the tags of each account and summarizes the ones that do not fit', async () => {
    setup({
      'GET /accounts': page([
        MANAGED,
        { ...EDITABLE, tags: ['uno', 'dos', 'tres', 'cuatro', 'cinco'] },
      ]),
    });
    renderApp('/accounts');
    await rowsLoaded();
    const managedRow = screen.getByRole('row', { name: /Nómina/ });
    expect(within(managedRow).getByText('rh')).toBeInTheDocument();
    const crowdedRow = screen.getByRole('row', { name: /Marketing/ });
    expect(within(crowdedRow).getByText('tres')).toBeInTheDocument();
    expect(within(crowdedRow).queryByText('cuatro')).toBeNull();
    expect(within(crowdedRow).getByText('+2')).toHaveAttribute('aria-hidden', 'true');
  });

  it('filters by an existing tag and goes back to all tags', async () => {
    const user = userEvent.setup();
    const api = setup({ 'GET /accounts/tags': TAGS });
    renderApp('/accounts');
    await rowsLoaded();
    await within(tagFilter()).findByRole('option', { name: 'Marca MX' });
    await user.selectOptions(tagFilter(), 'Marca MX');
    await waitFor(() => {
      expect(accountsCalls(api).at(-1)?.search.get('tag')).toBe('Marca MX');
    });
    await user.selectOptions(tagFilter(), es.accounts['filter.tagAll']);
    await waitFor(() => {
      expect(accountsCalls(api).at(-1)?.search.has('tag')).toBe(false);
    });
  });

  it('hides the tag filter while no account has tags', async () => {
    setup({ 'GET /accounts/tags': jsonResponse({ data: [] }) });
    renderApp('/accounts');
    await rowsLoaded();
    expect(screen.queryByRole('combobox', { name: es.accounts['filter.tagLabel'] })).toBeNull();
  });

  it('suggests existing tags while creating and adds the chosen one', async () => {
    const user = userEvent.setup();
    setup({ 'GET /accounts/tags': TAGS });
    renderApp('/accounts');
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: es.accounts['create.open'] }));
    const dialog = await screen.findByRole('dialog', { name: es.accounts['create.title'] });
    await within(dialog).findByRole('button', { name: addTagLabel('Marca MX') });

    await user.type(field(es.accounts['form.tags']), 'marca');
    expect(within(dialog).queryByRole('button', { name: addTagLabel('rh') })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: addTagLabel('Marca MX') }));
    expect(field(es.accounts['form.tags'])).toHaveValue('Marca MX, ');
    // Una etiqueta ya elegida deja de sugerirse.
    expect(within(dialog).queryByRole('button', { name: addTagLabel('Marca MX') })).toBeNull();
    expect(await axeViolations(dialog)).toEqual([]);
  });

  it('does not suggest a tag the account already has while editing', async () => {
    const user = userEvent.setup();
    setup({ 'GET /accounts/tags': TAGS });
    renderApp('/accounts');
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: editLabel('Nómina') }));
    const dialog = await screen.findByRole('dialog', {
      name: withName(es.accounts['edit.title'], 'Nómina'),
    });
    await within(dialog).findByRole('button', { name: addTagLabel('finanzas') });
    expect(within(dialog).queryByRole('button', { name: addTagLabel('rh') })).toBeNull();
  });

  it('reloads the tags after creating an account', async () => {
    const user = userEvent.setup();
    const api = setup({
      'GET /accounts/tags': TAGS,
      'POST /accounts': jsonResponse(accountFixture({ id: NEW_ID, displayName: 'Nueva' }), 201),
    });
    renderApp('/accounts');
    await rowsLoaded();
    await waitFor(() => {
      expect(api.callsTo('GET', '/accounts/tags')).toHaveLength(1);
    });
    await user.click(screen.getByRole('button', { name: es.accounts['create.open'] }));
    const dialog = await screen.findByRole('dialog', { name: es.accounts['create.title'] });
    await within(dialog).findByRole('option', { name: 'GitHub' });
    await user.selectOptions(field(es.accounts['create.platform']), PLATFORM_ID);
    await user.type(field(es.accounts['form.name']), 'Nueva');
    await user.click(within(dialog).getByRole('button', { name: es.accounts['create.submit'] }));
    await waitFor(() => {
      expect(api.callsTo('GET', '/accounts/tags').length).toBeGreaterThan(1);
    });
  });
});

describe('account row actions by screen size', () => {
  const menuLabel = (name: string) => withName(es.accounts['action.menuLabel'], name);

  it('shows icon buttons named for screen readers and titled for the mouse on desktop', async () => {
    setup();
    renderApp('/accounts');
    await rowsLoaded();
    const edit = screen.getByRole('button', { name: editLabel('Nómina') });
    expect(edit).toHaveAttribute('title', es.accounts['action.edit']);
    expect(edit).not.toHaveTextContent(es.accounts['action.edit']);
    expect(
      screen.getByRole('link', { name: withName(es.accounts['action.shareLabel'], 'Nómina') }),
    ).toHaveAttribute('title', es.accounts['action.share']);
    expect(screen.queryByRole('button', { name: menuLabel('Nómina') })).toBeNull();
  });

  it('groups the actions in a menu on narrow screens, archive last and set apart', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: false,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })),
    );
    const user = userEvent.setup();
    setup();
    renderApp('/accounts');
    await rowsLoaded();
    expect(screen.queryByRole('button', { name: editLabel('Nómina') })).toBeNull();

    const trigger = await waitFor(() => {
      const button = screen.getByRole('button', { name: menuLabel('Nómina') });
      expect(button).toBeEnabled();
      return button;
    });
    await user.click(trigger);
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([
      es.accounts['action.credentials'],
      es.accounts['action.share'],
      es.accounts['action.edit'],
      es.accounts['action.archive'],
    ]);
    expect(within(menu).getByRole('separator')).toBeInTheDocument();

    await user.click(within(menu).getByRole('menuitem', { name: es.accounts['action.edit'] }));
    expect(
      await screen.findByRole('dialog', { name: withName(es.accounts['edit.title'], 'Nómina') }),
    ).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('only offers the actions the row allows in the menu', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: false,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })),
    );
    const user = userEvent.setup();
    setup();
    renderApp('/accounts');
    await rowsLoaded();
    const trigger = await waitFor(() => {
      const button = screen.getByRole('button', { name: menuLabel('Soporte') });
      expect(button).toBeEnabled();
      return button;
    });
    await user.click(trigger);
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([es.accounts['action.credentials'], es.accounts['action.share']]);
    expect(within(menu).queryByRole('separator')).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe('accounts screen in English', () => {
  it('renders in English too', async () => {
    const { loadAccountsCatalog } = await import('@iam/i18n');
    const en = (await loadAccountsCatalog())['en-US'];
    setup();
    renderApp('/accounts', 'en-US');
    expect(await screen.findByRole('table', { name: en.caption })).toBeInTheDocument();
    await rowsLoaded();
    expect(screen.getByText(en['level.MANAGE'])).toBeInTheDocument();
  });
});

describe('accounts tree', () => {
  const credentialFixture = (overrides: Partial<Credential>): Credential => ({
    id: 'c0000000-0000-4000-8000-000000000001',
    accountId: MANAGED_ID,
    label: 'micorreox',
    kind: 'password_totp',
    lastRotatedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  });
  const credentialsPath = (id: string) => `/accounts/${id}/credentials`;
  const showLabel = (name: string) => withName(es.accounts['tree.show'], name);
  const hideLabel = (name: string) => withName(es.accounts['tree.hide'], name);

  function setupTree(extra: Record<string, Parameters<typeof stubApi>[0][string]> = {}) {
    return setup({
      [`GET ${credentialsPath(MANAGED_ID)}`]: jsonResponse({
        data: [
          credentialFixture({}),
          credentialFixture({
            id: 'c0000000-0000-4000-8000-000000000002',
            label: 'recuperación',
            kind: 'totp_only',
            lastRotatedAt: '2026-02-01T00:00:00.000Z',
          }),
        ],
      }),
      [`GET ${credentialsPath(EDITABLE_ID)}`]: jsonResponse({ data: [] }),
      [`GET ${credentialsPath(VIEWABLE_ID)}`]: jsonResponse({ data: [] }),
      ...extra,
    });
  }

  it('starts closed and asks for nothing until a row is opened', async () => {
    const user = userEvent.setup();
    const api = setupTree();
    renderApp('/accounts');
    await rowsLoaded();
    const toggle = screen.getByRole('button', { name: showLabel('Nómina') });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(api.callsTo('GET', credentialsPath(MANAGED_ID))).toHaveLength(0);

    await user.click(toggle);
    const list = await screen.findByRole('list', {
      name: withName(es.accounts['tree.listLabel'], 'Nómina'),
    });
    expect(within(list).getByText('micorreox')).toBeInTheDocument();
    expect(within(list).getByText('recuperación')).toBeInTheDocument();
    expect(within(list).getByText(es.accounts['tree.kind.password_totp'])).toBeInTheDocument();
    expect(within(list).getByText(es.accounts['tree.rotatedNever'])).toBeInTheDocument();
    expect(api.callsTo('GET', credentialsPath(MANAGED_ID))).toHaveLength(1);
    expect(api.callsTo('GET', credentialsPath(EDITABLE_ID))).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: hideLabel('Nómina') }));
    expect(screen.queryByText('micorreox')).toBeNull();
  });

  it('expands and collapses every account on the page with one button', async () => {
    const user = userEvent.setup();
    const api = setupTree();
    renderApp('/accounts');
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: es.accounts['tree.expandAll'] }));
    await screen.findByText('micorreox');
    for (const name of ['Nómina', 'Marketing', 'Soporte']) {
      expect(screen.getByRole('button', { name: hideLabel(name) })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    }
    await waitFor(() => {
      expect(api.callsTo('GET', credentialsPath(EDITABLE_ID))).toHaveLength(1);
      expect(api.callsTo('GET', credentialsPath(VIEWABLE_ID))).toHaveLength(1);
    });

    await user.click(screen.getByRole('button', { name: es.accounts['tree.collapseAll'] }));
    expect(screen.queryByText('micorreox')).toBeNull();
    expect(screen.getByRole('button', { name: showLabel('Marketing') })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('says so when an account has no credentials', async () => {
    const user = userEvent.setup();
    setupTree();
    renderApp('/accounts');
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: showLabel('Marketing') }));
    expect(await screen.findByText(es.accounts['tree.empty'])).toBeInTheDocument();
  });

  it('shows a retryable error without breaking the rest of the list', async () => {
    const user = userEvent.setup();
    let fail = true;
    setupTree({
      [`GET ${credentialsPath(MANAGED_ID)}`]: () =>
        fail ? problem(500, 'INTERNAL_ERROR') : jsonResponse({ data: [credentialFixture({})] }),
    });
    renderApp('/accounts');
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: showLabel('Nómina') }));
    const alert = await screen.findByRole('alert');
    expect(screen.getByText('Marketing')).toBeInTheDocument();
    fail = false;
    await user.click(within(alert).getByRole('button', { name: es.common['actions.retry'] }));
    expect(await screen.findByText('micorreox')).toBeInTheDocument();
  });

  it('has no accessibility violations with a row open', async () => {
    const user = userEvent.setup();
    setupTree();
    const { container } = renderApp('/accounts');
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: showLabel('Nómina') }));
    await screen.findByText('micorreox');
    expect(await axeViolations(container)).toEqual([]);
  });
});
