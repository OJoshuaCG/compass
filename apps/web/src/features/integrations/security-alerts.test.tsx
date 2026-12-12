import type { Permission, SecurityRecipient, TelegramIntegration } from '@iam/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { axeViolations } from '../../test/axe';
import { jsonResponse, meFixture, noContent, problem, stubApi } from '../../test/fake-api';
import { es, expectNoSecretsStored, field } from '../../test/helpers';
import { renderApp } from '../../test/render-app';

const PAGE = '/security-alerts';
const TELEGRAM_PATH = '/integrations/telegram';
const RECIPIENTS_PATH = '/integrations/security-recipients';
const LINK_PATH = `${RECIPIENTS_PATH}/link`;
const EVENTS_PATH = `${RECIPIENTS_PATH}/me/events`;
const BOT_ID = '0190d3c4-0000-7000-8000-0000000000b1';
const BOT_PATH = `${TELEGRAM_PATH}/${BOT_ID}`;
const SELF_ID = '5c9e6f3e-4c1a-4a53-9d9e-6b0f0a1f7a01';
const OTHER_ID = '0190d3c4-0000-7000-8000-0000000000c2';
const PERMISSIONS: Permission[] = ['alerts.security.manage'];
const VALID_TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const LINK_CODE = 'K7Q2-M9XD-4PLR';

const t = es.integrations;
const withName = (template: string, name: string) => template.replace('{{name}}', name);

const botFixture = (overrides: Partial<TelegramIntegration> = {}): TelegramIntegration => ({
  id: BOT_ID,
  kind: 'telegram_security',
  name: 'Bot de guardia',
  status: 'active',
  chatId: null,
  hasBotToken: true,
  createdAt: '2030-01-01T10:00:00.000Z',
  updatedAt: '2030-01-01T10:00:00.000Z',
  ...overrides,
});

const recipientFixture = (overrides: Partial<SecurityRecipient> = {}): SecurityRecipient => ({
  userId: SELF_ID,
  displayName: 'Ana Pérez',
  status: 'linked',
  eventCodes: ['totp_exported', 'root_transfer'],
  linkExpiresAt: null,
  linkedAt: '2030-01-01T10:00:00.000Z',
  isSelf: true,
  ...overrides,
});

const otherFixture = (overrides: Partial<SecurityRecipient> = {}): SecurityRecipient =>
  recipientFixture({
    userId: OTHER_ID,
    displayName: 'Beto Ruiz',
    isSelf: false,
    eventCodes: ['root_transfer'],
    ...overrides,
  });

type Routes = Parameters<typeof stubApi>[0];

function setup(routes: Routes = {}, permissions: Permission[] = PERMISSIONS) {
  return stubApi({
    'GET /me': jsonResponse(meFixture({ permissions, rank: 0 })),
    [`GET ${TELEGRAM_PATH}`]: jsonResponse({ data: [botFixture()] }),
    [`GET ${RECIPIENTS_PATH}`]: jsonResponse({ data: [] }),
    ...routes,
  });
}

const withRecipients = (...rows: SecurityRecipient[]): Routes => ({
  [`GET ${RECIPIENTS_PATH}`]: jsonResponse({ data: rows }),
});

async function pageLoaded(): Promise<void> {
  await screen.findByRole('heading', { level: 1, name: t['securityAlerts.title'] });
}

describe('security alerts: access', () => {
  it('answers as not found without the permission', async () => {
    const api = setup({}, []);
    renderApp(PAGE);

    expect(await screen.findByText(es.errors.NOT_FOUND)).toBeVisible();
    expect(screen.queryByRole('heading', { name: t['securityAlerts.title'] })).toBeNull();
    expect(api.callsTo('GET', RECIPIENTS_PATH)).toHaveLength(0);
  });

  it('offers the navigation entry only with the permission', async () => {
    setup();
    const { unmount } = renderApp('/');
    expect(
      await screen.findByRole('link', { name: es.common['nav.securityAlerts'] }),
    ).toHaveAttribute('href', PAGE);
    unmount();

    setup({}, []);
    renderApp('/');
    await screen.findByRole('navigation', { name: es.common['nav.label'] });
    expect(screen.queryByRole('link', { name: es.common['nav.securityAlerts'] })).toBeNull();
  });
});

describe('security alerts: security bot', () => {
  it('invites to set up the bot when there is none', async () => {
    setup({ [`GET ${TELEGRAM_PATH}`]: jsonResponse({ data: [] }) });
    renderApp(PAGE);
    await pageLoaded();

    expect(await screen.findByText(t['securityBot.empty'])).toBeVisible();
    expect(screen.getByRole('button', { name: t['securityBot.actions.configure'] })).toBeVisible();
  });

  it('shows a loading state and then an error with retry', async () => {
    const user = userEvent.setup();
    let mode: 'fail' | 'ok' = 'fail';
    setup({
      [`GET ${TELEGRAM_PATH}`]: () =>
        mode === 'fail' ? problem(500, 'INTERNAL') : jsonResponse({ data: [botFixture()] }),
    });
    renderApp(PAGE);
    await pageLoaded();

    const section = screen.getByRole('region', { name: t['securityBot.title'] });
    expect(await within(section).findByRole('alert')).toBeVisible();
    mode = 'ok';
    await user.click(within(section).getByRole('button', { name: es.common['actions.retry'] }));
    expect(await within(section).findByText('Bot de guardia')).toBeVisible();
  });

  it('creates the bot sending kind, name and token but no chat', async () => {
    const user = userEvent.setup();
    let created = false;
    const api = setup({
      [`GET ${TELEGRAM_PATH}`]: () => jsonResponse({ data: created ? [botFixture()] : [] }),
      [`POST ${TELEGRAM_PATH}`]: () => {
        created = true;
        return jsonResponse(botFixture(), 201);
      },
    });
    const { queryClient } = renderApp(PAGE);
    await pageLoaded();

    await user.click(
      await screen.findByRole('button', { name: t['securityBot.actions.configure'] }),
    );
    const dialog = await screen.findByRole('dialog', { name: t['securityBot.create.title'] });
    expect(within(dialog).queryByLabelText(new RegExp(t['telegram.form.chatId']))).toBeNull();
    expect(await axeViolations(dialog)).toEqual([]);
    await user.type(field(t['telegram.form.name']), 'Bot de guardia');
    await user.type(field(t['telegram.form.botToken']), VALID_TOKEN);
    await user.click(within(dialog).getByRole('button', { name: t['securityBot.create.submit'] }));

    expect(await screen.findByText(t['securityBot.created'])).toBeVisible();
    expect(api.callsTo('POST', TELEGRAM_PATH)[0]?.body).toEqual({
      kind: 'telegram_security',
      name: 'Bot de guardia',
      botToken: VALID_TOKEN,
    });
    expect(await screen.findByText(t['telegram.details.tokenSaved'])).toBeVisible();
    expect(document.body.textContent).not.toContain(VALID_TOKEN);
    expectNoSecretsStored(queryClient, [VALID_TOKEN]);
  });

  it('shows name and token state without chat or test button', async () => {
    setup({
      [`GET ${TELEGRAM_PATH}`]: jsonResponse({ data: [botFixture({ hasBotToken: false })] }),
    });
    renderApp(PAGE);
    await pageLoaded();

    expect(await screen.findByText(t['telegram.details.tokenMissing'])).toBeVisible();
    expect(screen.queryByText(t['telegram.details.chatId'])).toBeNull();
    expect(screen.queryByRole('button', { name: t['telegram.actions.test'] })).toBeNull();
  });

  it('renames the bot with a PUT that carries no chat', async () => {
    const user = userEvent.setup();
    const api = setup({ [`PUT ${BOT_PATH}`]: jsonResponse(botFixture({ name: 'Guardia' })) });
    renderApp(PAGE);
    await pageLoaded();

    await user.click(await screen.findByRole('button', { name: t['securityBot.actions.edit'] }));
    const dialog = await screen.findByRole('dialog', { name: t['securityBot.edit.title'] });
    const name = field(t['telegram.form.name']);
    await user.clear(name);
    await user.type(name, 'Guardia');
    await user.click(within(dialog).getByRole('button', { name: t['securityBot.edit.submit'] }));

    expect(await screen.findByText(t['securityBot.updated'])).toBeVisible();
    expect(api.callsTo('PUT', BOT_PATH)[0]?.body).toEqual({ name: 'Guardia' });
  });

  it('replaces the token through its own request', async () => {
    const user = userEvent.setup();
    const api = setup({ [`PUT ${BOT_PATH}/bot-token`]: jsonResponse(botFixture()) });
    renderApp(PAGE);
    await pageLoaded();

    await user.click(
      await screen.findByRole('button', { name: t['telegram.actions.changeToken'] }),
    );
    const dialog = await screen.findByRole('dialog', { name: t['telegram.token.title'] });
    await user.type(field(t['telegram.form.botToken']), VALID_TOKEN);
    await user.click(within(dialog).getByRole('button', { name: t['telegram.token.submit'] }));

    expect(await screen.findByText(t['telegram.tokenSaved'])).toBeVisible();
    expect(api.callsTo('PUT', `${BOT_PATH}/bot-token`)[0]?.body).toEqual({
      botToken: VALID_TOKEN,
    });
  });

  it('archives only after confirming', async () => {
    const user = userEvent.setup();
    const api = setup({
      [`DELETE ${BOT_PATH}`]: jsonResponse(botFixture({ status: 'archived' })),
    });
    renderApp(PAGE);
    await pageLoaded();

    await user.click(await screen.findByRole('button', { name: t['telegram.actions.archive'] }));
    const dialog = await screen.findByRole('dialog', {
      name: withName(t['telegram.archive.title'], 'Bot de guardia'),
    });
    expect(within(dialog).getByText(t['securityBot.archive.description'])).toBeVisible();
    expect(api.callsTo('DELETE', BOT_PATH)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: t['telegram.archive.confirm'] }));

    expect(await screen.findByText(t['securityBot.archived'])).toBeVisible();
    expect(api.callsTo('DELETE', BOT_PATH)).toHaveLength(1);
  });
});

describe('security alerts: my telegram', () => {
  const mineSection = () => screen.getByRole('region', { name: t['mine.title'] });

  it('shows not linked and offers to link, without event checkboxes', async () => {
    setup();
    renderApp(PAGE);
    await pageLoaded();

    expect(await within(mineSection()).findByText(t['mine.status.none'])).toBeVisible();
    expect(
      within(mineSection()).getByRole('button', { name: t['mine.actions.link'] }),
    ).toBeEnabled();
    expect(
      within(mineSection()).queryByRole('button', { name: t['mine.actions.unlink'] }),
    ).toBeNull();
    expect(within(mineSection()).queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('shows an error with retry when the list fails', async () => {
    setup({ [`GET ${RECIPIENTS_PATH}`]: problem(500, 'INTERNAL') });
    renderApp(PAGE);
    await pageLoaded();

    expect(await within(mineSection()).findByRole('alert')).toBeVisible();
    expect(
      within(mineSection()).getByRole('button', { name: es.common['actions.retry'] }),
    ).toBeVisible();
  });

  it('shows the code once with its instructions and drops it when closed', async () => {
    const user = userEvent.setup();
    const expiresAt = '2030-01-01T16:15:00.000Z';
    const api = setup({
      [`POST ${LINK_PATH}`]: jsonResponse({ code: LINK_CODE, expiresAt }, 201),
    });
    const { queryClient } = renderApp(PAGE);
    await pageLoaded();

    await user.click(
      await within(mineSection()).findByRole('button', { name: t['mine.actions.link'] }),
    );
    const dialog = await screen.findByRole('dialog', { name: t['mine.link.title'] });

    expect(within(dialog).getByText(`/start ${LINK_CODE}`)).toBeVisible();
    expect(within(dialog).getByText(t['mine.link.instructions'])).toBeVisible();
    expect(within(dialog).getByText(t['mine.link.delay'])).toBeVisible();
    expect(
      within(dialog).getByText(/Vale hasta las .* y solo se puede usar una vez/),
    ).toBeVisible();
    expect(within(dialog).getByRole('button', { name: t['mine.link.copy'] })).toBeVisible();
    expect(await axeViolations(dialog)).toEqual([]);
    expect(api.callsTo('POST', LINK_PATH)).toHaveLength(1);
    expectNoSecretsStored(queryClient, [LINK_CODE]);

    await user.click(within(dialog).getByRole('button', { name: es.common['actions.close'] }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.body.textContent).not.toContain(LINK_CODE);
    expectNoSecretsStored(queryClient, [LINK_CODE]);
  });

  it('explains that the security bot is missing when the server answers 409', async () => {
    const user = userEvent.setup();
    setup({ [`POST ${LINK_PATH}`]: problem(409, 'INTEGRATIONS.SECURITY_CHANNEL_MISSING') });
    renderApp(PAGE);
    await pageLoaded();

    await user.click(
      await within(mineSection()).findByRole('button', { name: t['mine.actions.link'] }),
    );

    expect(await within(mineSection()).findByRole('alert')).toHaveTextContent(
      es.errors['INTEGRATIONS.SECURITY_CHANNEL_MISSING'],
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the pending state with the deadline and the linked state with its date', async () => {
    setup(
      withRecipients(
        recipientFixture({
          status: 'pending',
          linkExpiresAt: '2030-01-01T16:15:00.000Z',
          linkedAt: null,
        }),
      ),
    );
    const { unmount } = renderApp(PAGE);
    await pageLoaded();
    expect(await within(mineSection()).findByText(/Esperando el código hasta las/)).toBeVisible();
    unmount();

    setup(withRecipients(recipientFixture()));
    renderApp(PAGE);
    await pageLoaded();
    expect(await within(mineSection()).findByText(/Vinculado desde/)).toBeVisible();
  });

  it('says so when the pending code has already expired instead of waiting in vain', async () => {
    setup(
      withRecipients(
        recipientFixture({
          status: 'pending',
          linkExpiresAt: '2020-01-01T16:15:00.000Z',
          linkedAt: null,
        }),
      ),
    );
    renderApp(PAGE);
    await pageLoaded();

    expect(
      await within(mineSection()).findByText('Código vencido: genera uno nuevo'),
    ).toBeVisible();
    expect(within(mineSection()).queryByText(/Esperando el código hasta las/)).toBeNull();
  });

  it('warns that linking again removes the current chat and relabels the button', async () => {
    setup(withRecipients(recipientFixture()));
    renderApp(PAGE);
    await pageLoaded();

    const section = mineSection();
    expect(await within(section).findByText(/se borra tu chat actual/)).toBeVisible();
    expect(within(section).getByRole('button', { name: 'Volver a vincular' })).toBeVisible();
    expect(within(section).queryByRole('button', { name: 'Vincular mi Telegram' })).toBeNull();
  });

  it('unsubscribes myself with a DELETE on my own id', async () => {
    const user = userEvent.setup();
    let removed = false;
    const api = setup({
      [`GET ${RECIPIENTS_PATH}`]: () =>
        jsonResponse({
          data: removed ? [recipientFixture({ status: 'unlinked' })] : [recipientFixture()],
        }),
      [`DELETE ${RECIPIENTS_PATH}/${SELF_ID}`]: () => {
        removed = true;
        return noContent();
      },
    });
    renderApp(PAGE);
    await pageLoaded();

    await user.click(
      await within(mineSection()).findByRole('button', { name: t['mine.actions.unlink'] }),
    );

    expect(await screen.findByText(t['mine.unlinked'])).toBeVisible();
    expect(api.callsTo('DELETE', `${RECIPIENTS_PATH}/${SELF_ID}`)).toHaveLength(1);
    expect(await within(mineSection()).findByText(t['mine.status.none'])).toBeVisible();
  });

  it('saves the chosen events and refuses to save none', async () => {
    const user = userEvent.setup();
    const api = setup({
      ...withRecipients(recipientFixture({ eventCodes: ['totp_exported'] })),
      [`PUT ${EVENTS_PATH}`]: noContent(),
    });
    renderApp(PAGE);
    await pageLoaded();

    const totp = await screen.findByRole('checkbox', { name: t['events.totp_exported.label'] });
    const emergency = screen.getByRole('checkbox', { name: t['events.emergency_code_used.label'] });
    const save = within(mineSection()).getByRole('button', { name: t['mine.events.save'] });
    expect(totp).toBeChecked();
    expect(emergency).not.toBeChecked();
    expect(emergency).toHaveAccessibleDescription(t['events.emergency_code_used.help']);
    expect(save).toBeDisabled();

    await user.click(totp);
    expect(await screen.findByText(t['mine.events.atLeastOne'])).toBeVisible();
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(t['mine.events.atLeastOne']);

    await user.click(emergency);
    await user.click(screen.getByRole('checkbox', { name: t['events.root_transfer.label'] }));
    expect(screen.queryByText(t['mine.events.atLeastOne'])).toBeNull();
    await user.click(save);

    expect(await screen.findByText(t['mine.events.saved'])).toBeVisible();
    expect(api.callsTo('PUT', EVENTS_PATH)[0]?.body).toEqual({
      eventCodes: ['root_transfer', 'emergency_code_used'],
    });
  });
});

describe('security alerts: recipients', () => {
  const recipientsSection = () => screen.getByRole('region', { name: t['recipients.title'] });

  it('shows an empty state when nobody is linked', async () => {
    setup();
    renderApp(PAGE);
    await pageLoaded();

    expect(await within(recipientsSection()).findByText(t['recipients.empty.title'])).toBeVisible();
  });

  it('shows an error with retry when the list fails', async () => {
    const user = userEvent.setup();
    let mode: 'fail' | 'ok' = 'fail';
    setup({
      [`GET ${RECIPIENTS_PATH}`]: () =>
        mode === 'fail' ? problem(500, 'INTERNAL') : jsonResponse({ data: [otherFixture()] }),
    });
    renderApp(PAGE);
    await pageLoaded();

    const alert = await within(recipientsSection()).findByRole('alert');
    expect(alert).toBeVisible();
    mode = 'ok';
    await user.click(
      within(recipientsSection()).getByRole('button', { name: es.common['actions.retry'] }),
    );
    expect(await within(recipientsSection()).findByText('Beto Ruiz')).toBeVisible();
  });

  it('lists name, status and event count, and offers Remove only on other people', async () => {
    setup(
      withRecipients(
        recipientFixture(),
        otherFixture(),
        otherFixture({
          userId: '0190d3c4-0000-7000-8000-0000000000c3',
          displayName: 'Carla Soto',
          status: 'pending',
          linkExpiresAt: '2030-01-01T16:15:00.000Z',
          eventCodes: [],
        }),
      ),
    );
    const { container } = renderApp(PAGE);
    await pageLoaded();

    const table = await within(recipientsSection()).findByRole('table');
    expect(within(table).getByText('Ana Pérez')).toBeVisible();
    expect(within(table).getByText(t['recipients.you'])).toBeVisible();
    expect(within(table).getAllByText(t['recipients.status.linked'])).toHaveLength(2);
    expect(within(table).getByText(t['recipients.status.pending'])).toBeVisible();
    expect(within(table).getByText('2 de 5')).toBeVisible();
    expect(
      within(table).getByRole('button', {
        name: withName(t['recipients.remove.label'], 'Beto Ruiz'),
      }),
    ).toBeVisible();
    expect(within(table).queryAllByRole('button', { name: /^Quitar a / })).toHaveLength(2);
    expect(
      within(table).queryByRole('button', {
        name: withName(t['recipients.remove.label'], 'Ana Pérez'),
      }),
    ).toBeNull();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('removes a person only after confirming', async () => {
    const user = userEvent.setup();
    let removed = false;
    const api = setup({
      [`GET ${RECIPIENTS_PATH}`]: () =>
        jsonResponse({
          data: removed ? [recipientFixture()] : [recipientFixture(), otherFixture()],
        }),
      [`DELETE ${RECIPIENTS_PATH}/${OTHER_ID}`]: () => {
        removed = true;
        return noContent();
      },
    });
    renderApp(PAGE);
    await pageLoaded();

    await user.click(
      await screen.findByRole('button', {
        name: withName(t['recipients.remove.label'], 'Beto Ruiz'),
      }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: withName(t['recipients.remove.title'], 'Beto Ruiz'),
    });
    expect(api.callsTo('DELETE', `${RECIPIENTS_PATH}/${OTHER_ID}`)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: t['recipients.remove.confirm'] }));

    expect(await screen.findByText(t['recipients.removed'])).toBeVisible();
    expect(api.callsTo('DELETE', `${RECIPIENTS_PATH}/${OTHER_ID}`)).toHaveLength(1);
    await waitFor(() => {
      expect(within(recipientsSection()).queryByText('Beto Ruiz')).toBeNull();
    });
  });

  it('keeps everyone when the confirmation is cancelled', async () => {
    const user = userEvent.setup();
    const api = setup(withRecipients(recipientFixture(), otherFixture()));
    renderApp(PAGE);
    await pageLoaded();

    await user.click(
      await screen.findByRole('button', {
        name: withName(t['recipients.remove.label'], 'Beto Ruiz'),
      }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: es.common['actions.cancel'] }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(api.callsTo('DELETE', `${RECIPIENTS_PATH}/${OTHER_ID}`)).toHaveLength(0);
  });
});

describe('security alerts: accessibility and language', () => {
  it('has no axe violations with the three sections filled', async () => {
    setup(withRecipients(recipientFixture(), otherFixture()));
    const { container } = renderApp(PAGE);
    await pageLoaded();
    await screen.findByText('Beto Ruiz');

    expect(await axeViolations(container)).toEqual([]);
  });

  it('renders in English', async () => {
    setup(withRecipients(recipientFixture()));
    renderApp(PAGE, 'en-US');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Security alerts on Telegram' }),
    ).toBeVisible();
    expect(await screen.findByRole('checkbox', { name: 'TOTP seed exported' })).toBeChecked();
  });
});
