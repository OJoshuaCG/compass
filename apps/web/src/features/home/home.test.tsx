import type { Permission } from '@iam/contracts';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { axeViolations } from '../../test/axe';
import { jsonResponse, meFixture, stubApi } from '../../test/fake-api';
import { es } from '../../test/helpers';
import { renderApp } from '../../test/render-app';

const c = es.common;

const SESSION = {
  createdAt: '2030-01-01T10:00:00.000Z',
  lastSeenAt: '2030-01-01T11:00:00.000Z',
  expiresAt: '2030-01-02T10:00:00.000Z',
  userAgent: null,
  ip: null,
};
const users = (count: number, nextCursor: string | null = null) =>
  jsonResponse({
    data: Array.from({ length: count }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      displayName: `Persona ${String(i)}`,
      email: `p${String(i)}@example.com`,
      rank: 3,
    })),
    page: { nextCursor, limit: 100 },
  });

/** Personas a cargo (`GET /users/managed`), con la forma completa de su contrato. */
const managed = (count: number) =>
  onePage(
    Array.from({ length: count }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      displayName: `Persona ${String(i)}`,
      email: `p${String(i)}@example.com`,
      rank: 3,
      status: 'active',
      managedBy: null,
      managerName: null,
      roleNames: null,
    })),
  );

/** Cuentas del inventario con la forma de su contrato; `nextCursor` simula que hay más páginas. */
const inventoryPage = (count: number, nextCursor: string | null) =>
  jsonResponse({
    data: Array.from({ length: count }, (_, i) => ({
      id: crypto.randomUUID(),
      platformId: crypto.randomUUID(),
      displayName: `Cuenta ${String(i)}`,
      handle: null,
      ownerGroupId: null,
      tags: [],
      status: 'active',
      myLevel: null,
      createdAt: '2030-01-01T10:00:00.000Z',
      lastChangedAt: null,
      passwordAge: 'unknown',
    })),
    page: { nextCursor, limit: 100 },
  });

/** Una sola página, con la forma paginada que devuelven ahora todas las listas. */
const onePage = (data: unknown[]) => jsonResponse({ data, page: { nextCursor: null, limit: 100 } });

function setup(permissions: Permission[] = []) {
  return stubApi({
    'GET /me': jsonResponse(meFixture({ permissions })),
    'GET /users': users(3),
    'GET /invitations': onePage([
      {
        id: '11111111-1111-4111-8111-111111111111',
        email: 'vencida@example.com',
        rank: 3,
        createdAt: '2030-01-01T00:00:00.000Z',
        expiresAt: '2030-01-04T00:00:00.000Z',
        expired: true,
      },
    ]),
    'GET /me/sessions': onePage([
      { ...SESSION, id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', current: true },
      { ...SESSION, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', current: false },
    ]),
    'GET /me/passkeys': onePage([]),
  });
}

describe('home screen', () => {
  it('greets by first name and shows the phase 1a metrics without accessibility violations', async () => {
    setup(['user.invite']);
    const { container } = renderApp('/');
    expect(
      await screen.findByRole('heading', { level: 1, name: c['home.title'] }),
    ).toBeInTheDocument();
    expect(screen.getByText(c['home.greeting'].replace('{{name}}', 'Ana'))).toBeInTheDocument();

    const people = await screen.findByRole('region', { name: c['home.stats.people'] });
    expect(await within(people).findByText('3')).toBeInTheDocument();
    const sessions = screen.getByRole('region', { name: c['home.stats.sessions'] });
    expect(await within(sessions).findByText('2')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: c['home.stats.invitations'] })).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('lists what needs attention, with links to where it is resolved', async () => {
    setup(['user.invite']);
    renderApp('/');
    const panel = await screen.findByRole('region', { name: c['home.attention.title'] });
    expect(
      await within(panel).findByText(
        c['home.attention.invitationExpired'].replace('{{email}}', 'vencida@example.com'),
      ),
    ).toBeInTheDocument();
    expect(within(panel).getByText(c['home.attention.noPasskey'])).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: c['home.attention.register'] })).toHaveAttribute(
      'href',
      '/security',
    );
    expect(
      within(panel).getByText(c['home.attention.otherSessions_one'].replace('{{count}}', '1')),
    ).toBeInTheDocument();
  });

  it('does not ask for invitations without the invite permission', async () => {
    const api = setup();
    renderApp('/');
    await screen.findByRole('region', { name: c['home.stats.people'] });
    expect(screen.queryByRole('region', { name: c['home.stats.invitations'] })).toBeNull();
    expect(api.callsTo('GET', '/invitations')).toHaveLength(0);
  });

  it('shows "100+" when the directory has more than one page', async () => {
    setup();
    stubApi({
      'GET /me': jsonResponse(meFixture()),
      'GET /users': users(100, 'next'),
      'GET /me/sessions': onePage([]),
      'GET /me/passkeys': onePage([]),
    });
    renderApp('/');
    const people = await screen.findByRole('region', { name: c['home.stats.people'] });
    expect(await within(people).findByText('100+')).toBeInTheDocument();
  });

  it('adds the team and inventory counts from main, exact or explicitly unavailable', async () => {
    stubApi({
      'GET /me': jsonResponse(meFixture({ permissions: ['vault.inventory.read'] })),
      'GET /users': users(3),
      'GET /users/managed': managed(2),
      'GET /accounts/inventory': inventoryPage(100, 'next'),
      'GET /me/sessions': onePage([]),
      'GET /me/passkeys': onePage([]),
    });
    const { container } = renderApp('/');
    const team = await screen.findByRole('region', { name: c['home.stats.team'] });
    expect(await within(team).findByText('2')).toBeInTheDocument();
    expect(within(team).getByText(c['home.stats.teamHint'])).toBeInTheDocument();
    // Más filas de las que caben en una consulta: nunca se inventa un total.
    const inventory = screen.getByRole('region', { name: c['home.stats.inventory'] });
    expect(await within(inventory).findByText(c['home.stats.unavailableHint'])).toBeInTheDocument();
    expect(within(inventory).queryByText('100+')).toBeNull();
    expect(
      // El menú lateral también tiene «Cuentas»: el acceso directo se busca solo en el contenido.
      within(screen.getByRole('main')).getByRole('link', {
        name: new RegExp(c['home.shortcuts.accounts']),
      }),
    ).toHaveAttribute('href', '/accounts');
    expect(await axeViolations(container)).toEqual([]);
  });

  it('hides the inventory count without the inventory permission and never asks for it', async () => {
    const api = stubApi({
      'GET /me': jsonResponse(meFixture()),
      'GET /users': users(3),
      'GET /users/managed': onePage([]),
      'GET /me/sessions': onePage([]),
      'GET /me/passkeys': onePage([]),
    });
    renderApp('/');
    const team = await screen.findByRole('region', { name: c['home.stats.team'] });
    expect(await within(team).findByText(c['home.stats.teamNone'])).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: c['home.stats.inventory'] })).toBeNull();
    expect(api.callsTo('GET', '/accounts/inventory')).toHaveLength(0);
  });
});
