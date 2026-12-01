import type { AuditChainSummary, AuditEventView, Permission } from '@iam/contracts';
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
const HASH_A = 'a91f07c2e8d4b31f6a0e95c7d2b84f13c0e5f90a3d7c2e18b46f9d0c5a2e7b31';
const HASH_B = 'b2e1c07f4a9d36e85b1c0a7f2d94e6b304aa5f90a3d7c2e18b46f9d0c5a2e7b3';
const HASH_C = 'c3f2d18a5bae47f96c2d1b8a3e05f7c415bb6aa1b4e8d3f29c57a0e1d6b3f8c4';

function eventFixture(overrides: Partial<AuditEventView> & { id: string }): AuditEventView {
  return {
    seq: '10',
    createdAt: '2026-11-29T15:30:00.000Z',
    action: 'credential.revealed',
    outcome: 'success',
    reasonCode: null,
    actor: ANA,
    targetType: 'credential',
    targetId: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
    targetName: 'Instagram · Marca MX',
    ip: '203.0.113.7',
    requestId: 'req_01HZX3',
    metadata: {},
    prevHash: HASH_B,
    hash: HASH_A,
    ...overrides,
  };
}

const REVEALED = eventFixture({
  id: '11111111-1111-4111-8111-111111111111',
  seq: '12',
  metadata: { reason: 'Recuperar acceso tras cambio de dispositivo', attempt: 2, forced: false },
});
const DENIED = eventFixture({
  id: '22222222-2222-4222-8222-222222222222',
  seq: '11',
  action: 'authz.denied',
  outcome: 'denied',
  reasonCode: 'AUTHZ.PERMISSION',
  actor: LUIS,
  targetName: null,
  metadata: { permission: 'vault.credential.reveal' },
  hash: HASH_B,
  prevHash: HASH_C,
});
const UNKNOWN = eventFixture({
  id: '33333333-3333-4333-8333-333333333333',
  seq: '10',
  action: 'billing.invoice_sent',
  actor: null,
  targetType: 'invoice',
  targetName: null,
  ip: null,
  requestId: null,
  hash: HASH_C,
  prevHash: '',
});

const CHAIN: AuditChainSummary = {
  totalEvents: '18204',
  lastHash: HASH_A,
  lastEventAt: '2026-11-29T15:30:00.000Z',
};

type AuditApiOptions = {
  permissions?: Permission[];
  events?: AuditEventView[];
  chain?: Response;
};

function auditApi({ permissions = ['audit.read_all'], events, chain }: AuditApiOptions = {}) {
  return stubApi({
    'GET /me': jsonResponse(meFixture({ permissions })),
    'GET /audit/events': ({ search }) =>
      jsonResponse({
        data: events ?? [REVEALED, DENIED],
        page: { nextCursor: search.get('cursor') === null ? 'cursor-2' : null, limit: 25 },
      }),
    'GET /audit/chain': chain ?? jsonResponse(CHAIN),
  });
}

const lastEventsCall = (api: ReturnType<typeof auditApi>) =>
  api.callsTo('GET', '/audit/events').at(-1);
const eventsTable = () => screen.findByRole('table', { name: c['audit.caption'] });
const sidebar = () => screen.getByRole('navigation', { name: c['nav.label'] });

describe('audit screen', () => {
  it('lists the real events and the chain status without accessibility violations', async () => {
    const api = auditApi();
    const { container } = renderApp('/audit');
    expect(
      await screen.findByRole('heading', { level: 1, name: c['audit.title'] }),
    ).toBeInTheDocument();

    const table = await eventsTable();
    expect(await within(table).findByText(c['audit.action.credential.revealed'])).toBeVisible();
    expect(within(table).getByText('Ana Pérez')).toBeVisible();
    expect(within(table).getByText('Instagram · Marca MX')).toBeVisible();
    // La negación muestra el permiso negado en lugar del objeto, y su resultado con texto.
    expect(within(table).getByText(c['audit.action.authz.denied'])).toBeVisible();
    expect(within(table).getByText('vault.credential.reveal')).toBeVisible();
    expect(within(table).getByText(c['audit.result.denied'])).toBeVisible();
    expect(within(table).getByText(c['audit.result.success'])).toBeVisible();
    // Sin datos de la maqueta: ni aviso de vista previa ni exportación.
    expect(screen.queryByRole('button', { name: /CSV/ })).toBeNull();

    expect(Object.fromEntries(lastEventsCall(api)?.search ?? [])).toEqual({
      limit: '25',
      range: '7d',
    });
    expect(await axeViolations(container)).toEqual([]);
  });

  it('shows the total, the abbreviated last hash and the date of the last event', async () => {
    auditApi();
    renderApp('/audit');
    const chain = await screen.findByRole('region', { name: c['audit.chain.title'] });
    expect(await within(chain).findByText('18,204')).toBeVisible();
    expect(within(chain).getByText('a91f…7b31')).toBeInTheDocument();
    expect(within(chain).getByText(/^Último evento: /)).toBeVisible();
  });

  it('does not ask for the chain, nor show it, with only audit.read_scope', async () => {
    const api = auditApi({ permissions: ['audit.read_scope'] });
    renderApp('/audit');
    const table = await eventsTable();
    await within(table).findByText(c['audit.action.credential.revealed']);
    expect(screen.queryByRole('region', { name: c['audit.chain.title'] })).toBeNull();
    expect(api.callsTo('GET', '/audit/chain')).toHaveLength(0);
  });

  it('keeps the table working when the chain request fails', async () => {
    const api = auditApi({ chain: problem(500, 'INTERNAL') });
    renderApp('/audit');
    const table = await eventsTable();
    await within(table).findByText(c['audit.action.credential.revealed']);
    await waitFor(() => {
      expect(api.callsTo('GET', '/audit/chain').length).toBeGreaterThan(0);
    });
    expect(screen.queryByRole('region', { name: c['audit.chain.title'] })).toBeNull();
  });

  it('keeps the table working when the chain answers 403', async () => {
    auditApi({ chain: problem(403, 'AUTHZ.PERMISSION') });
    renderApp('/audit');
    const table = await eventsTable();
    await within(table).findByText(c['audit.action.credential.revealed']);
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: c['audit.chain.title'] })).toBeNull();
    });
    expect(within(table).getByText('Ana Pérez')).toBeVisible();
  });
});

describe('audit filters', () => {
  it('changes the request and the URL with the type, and marks the pressed filter', async () => {
    const user = userEvent.setup();
    const api = auditApi();
    const { router } = renderApp('/audit');
    const table = await eventsTable();
    await within(table).findByText('Ana Pérez');
    expect(screen.getByRole('button', { name: c['audit.types.all'] })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    const denied = screen.getByRole('button', { name: c['audit.types.denied'] });
    await user.click(denied);
    await waitFor(() => {
      expect(lastEventsCall(api)?.search.get('type')).toBe('denied');
    });
    expect(denied).toHaveAttribute('aria-pressed', 'true');
    expect(router.state.location.search).toMatchObject({ type: 'denied' });

    // Volver a «Todos» reutiliza la caché de esa vista (vigente 30 s): no hace falta otra petición.
    await user.click(screen.getByRole('button', { name: c['audit.types.all'] }));
    await waitFor(() => {
      expect(router.state.location.search).not.toHaveProperty('type');
    });
    expect(screen.getByRole('button', { name: c['audit.types.all'] })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('changes the request with the period', async () => {
    const user = userEvent.setup();
    const api = auditApi();
    renderApp('/audit');
    await within(await eventsTable()).findByText('Ana Pérez');
    await user.click(screen.getByRole('button', { name: c['audit.range.30d'] }));
    await waitFor(() => {
      expect(lastEventsCall(api)?.search.get('range')).toBe('30d');
    });
    expect(screen.getByRole('button', { name: c['audit.range.30d'] })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('commits the search once the user stops typing', async () => {
    const user = userEvent.setup();
    const api = auditApi();
    const { router } = renderApp('/audit');
    await within(await eventsTable()).findByText('Ana Pérez');
    await user.type(screen.getByRole('searchbox', { name: c['audit.search.label'] }), 'luis');
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ q: 'luis' });
    });
    await waitFor(() => {
      expect(lastEventsCall(api)?.search.get('q')).toBe('luis');
    });
    // Una petición por pausa, no una por tecla.
    expect(api.callsTo('GET', '/audit/events').some((call) => call.search.get('q') === 'l')).toBe(
      false,
    );
  });

  it('reads type, period, search and limit from the URL, and degrades invalid values', async () => {
    const api = auditApi();
    renderApp('/audit?type=share&range=24h&q=ana&limit=50');
    await within(await eventsTable()).findByText('Ana Pérez');
    expect(Object.fromEntries(lastEventsCall(api)?.search ?? [])).toEqual({
      type: 'share',
      range: '24h',
      q: 'ana',
      limit: '50',
    });
    expect(screen.getByRole('searchbox', { name: c['audit.search.label'] })).toHaveValue('ana');
  });

  it('falls back to defaults when the URL carries invalid values', async () => {
    const api = auditApi();
    renderApp('/audit?type=bogus&range=1y&limit=7');
    await within(await eventsTable()).findByText('Ana Pérez');
    expect(Object.fromEntries(lastEventsCall(api)?.search ?? [])).toEqual({
      limit: '25',
      range: '7d',
    });
  });

  it('goes back to the first page when the type changes, instead of reusing the old cursor', async () => {
    const user = userEvent.setup();
    const api = auditApi();
    renderApp('/audit');
    await within(await eventsTable()).findByText('Ana Pérez');
    await user.click(screen.getByRole('button', { name: c['table.next'] }));
    await waitFor(() => {
      expect(lastEventsCall(api)?.search.get('cursor')).toBe('cursor-2');
    });

    await user.click(screen.getByRole('button', { name: c['audit.types.share'] }));
    await waitFor(() => {
      expect(lastEventsCall(api)?.search.get('type')).toBe('share');
    });
    expect(lastEventsCall(api)?.search.has('cursor')).toBe(false);
  });
});

describe('audit states', () => {
  it('shows the empty state and clears the filters from it', async () => {
    const user = userEvent.setup();
    const api = auditApi({ events: [] });
    renderApp('/audit?type=denied&q=nadie');
    expect(await screen.findByText(c['table.emptyFiltered.title'])).toBeVisible();
    await user.click(screen.getByRole('button', { name: c['table.clearFilters'] }));
    await waitFor(() => {
      expect(lastEventsCall(api)?.search.has('type')).toBe(false);
    });
    expect(lastEventsCall(api)?.search.has('q')).toBe(false);
    expect(await screen.findByText(c['audit.empty.title'])).toBeVisible();
  });

  it('shows the translated error with retry when the list fails', async () => {
    const user = userEvent.setup();
    let fail = true;
    stubApi({
      'GET /me': jsonResponse(meFixture({ permissions: ['audit.read_all'] })),
      'GET /audit/chain': jsonResponse(CHAIN),
      'GET /audit/events': () => {
        if (fail) return problem(403, 'AUTHZ.PERMISSION');
        return jsonResponse({ data: [REVEALED], page: { nextCursor: null, limit: 25 } });
      },
    });
    renderApp('/audit');
    expect(await screen.findByText(new RegExp(es.errors['AUTHZ.PERMISSION']))).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: c['actions.retry'] }));
    expect(await within(await eventsTable()).findByText('Ana Pérez')).toBeInTheDocument();
  });

  it('falls back to the raw action and object type for events it has no wording for', async () => {
    auditApi({ events: [UNKNOWN] });
    renderApp('/audit');
    const table = await eventsTable();
    expect(await within(table).findByText('billing.invoice_sent')).toBeVisible();
    expect(within(table).getByText('invoice')).toBeVisible();
    expect(within(table).getByText(c['audit.unknownActor'])).toBeVisible();
    // Nunca una clave de i18n a la vista.
    expect(within(table).queryByText(/^audit\./)).toBeNull();
  });
});

describe('event detail', () => {
  async function openDetail(label: string) {
    const user = userEvent.setup();
    const table = await eventsTable();
    await within(table).findByText(label);
    const open = within(table)
      .getAllByRole('button')
      .find((button) => button.getAttribute('aria-label')?.includes(label));
    if (open === undefined) throw new Error('missing detail button');
    await user.click(open);
    return screen.findByRole('dialog', { name: label });
  }

  it('shows person, object, reason, IP, request, metadata and chaining of the event', async () => {
    auditApi();
    const { baseElement } = renderApp('/audit');
    const dialog = await openDetail(c['audit.action.credential.revealed']);
    expect(within(dialog).getByText('Ana Pérez')).toBeVisible();
    expect(within(dialog).getByText('Instagram · Marca MX')).toBeVisible();
    expect(within(dialog).getByText('Recuperar acceso tras cambio de dispositivo')).toBeVisible();
    expect(within(dialog).getByText('203.0.113.7')).toBeVisible();
    expect(within(dialog).getByText('req_01HZX3')).toBeVisible();
    expect(within(dialog).getByText('attempt')).toBeVisible();
    expect(within(dialog).getByText('2')).toBeVisible();
    expect(within(dialog).getByText('forced')).toBeVisible();
    expect(within(dialog).getByText('false')).toBeVisible();
    expect(within(dialog).getByText(HASH_A)).toBeVisible();
    expect(within(dialog).getByText(HASH_B)).toBeVisible();
    expect(await axeViolations(baseElement)).toEqual([]);
  });

  it('shows the reason code and the denied permission of a denial', async () => {
    auditApi();
    renderApp('/audit');
    const dialog = await openDetail(c['audit.action.authz.denied']);
    expect(within(dialog).getByText('AUTHZ.PERMISSION')).toBeVisible();
    expect(within(dialog).getByText('permission')).toBeVisible();
    // El permiso aparece como objeto del evento y, otra vez, entre los metadatos.
    expect(within(dialog).getAllByText('vault.credential.reveal')).toHaveLength(2);
    expect(within(dialog).getByText(c['audit.resultLong.denied'])).toBeVisible();
  });

  it('shows the start of the chain, the missing data and the raw action of an unknown event', async () => {
    auditApi({ events: [UNKNOWN] });
    renderApp('/audit');
    const dialog = await openDetail('billing.invoice_sent');
    expect(within(dialog).getByText(c['audit.field.genesis'])).toBeVisible();
    expect(within(dialog).getAllByText(c['audit.field.none']).length).toBeGreaterThan(0);
    expect(within(dialog).getByText(c['audit.kind.other'])).toBeVisible();
  });
});

describe('audit access', () => {
  it('has a menu entry for people who can read the audit', async () => {
    auditApi({ permissions: ['audit.read_scope'] });
    renderApp('/security');
    await screen.findByRole('link', { name: c['nav.security'] });
    expect(within(sidebar()).getByRole('link', { name: c['nav.audit'] })).toBeVisible();
  });

  it('hides the menu entry without audit permissions', async () => {
    auditApi({ permissions: [] });
    renderApp('/security');
    await screen.findByRole('link', { name: c['nav.security'] });
    expect(within(sidebar()).queryByRole('link', { name: c['nav.audit'] })).toBeNull();
  });

  it('answers as not found, without asking for events, when /audit is opened without permissions', async () => {
    const api = auditApi({ permissions: [] });
    renderApp('/audit');
    expect(await screen.findByText(es.errors.NOT_FOUND)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: c['audit.caption'] })).toBeNull();
    expect(api.callsTo('GET', '/audit/events')).toHaveLength(0);
    expect(api.callsTo('GET', '/audit/chain')).toHaveLength(0);
  });

  it('renders in English too', async () => {
    const en = resources['en-US'].common;
    auditApi();
    renderApp('/audit', 'en-US');
    const table = await screen.findByRole('table', { name: en['audit.caption'] });
    expect(await within(table).findByText(en['audit.action.credential.revealed'])).toBeVisible();
    expect(within(table).getByText(en['audit.result.denied'])).toBeVisible();
  });
});
