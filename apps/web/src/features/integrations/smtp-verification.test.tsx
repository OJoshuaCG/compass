import type { Permission } from '@iam/contracts';
import { renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../shared/api';
import { markReauthCancelled } from '../../shared/api/api-error';
import { jsonResponse, meFixture, stubApi } from '../../test/fake-api';
import { es, field } from '../../test/helpers';
import { renderApp } from '../../test/render-app';

import * as integrationsApi from './api/integrations-api';
import { useSmtpVerification } from './containers/use-smtp-verification';
import { SMTP_VERIFY_DELAY_MS } from './model/smtp-settings-model';

const PAGE = '/alerts';
const SETTINGS_PATH = '/integrations/alert-settings';
const SMTP_PATH = '/integrations/smtp';
const VERIFY_PATH = `${SMTP_PATH}/verify`;
const PERMISSIONS: Permission[] = ['alerts.infra.manage'];
const PASSWORD = 'Sup3r-secret-smtp-pass';

const t = es.integrations;

type Routes = Parameters<typeof stubApi>[0];

function setup(routes: Routes = {}) {
  return stubApi({
    'GET /me': jsonResponse(meFixture({ permissions: PERMISSIONS, rank: 0 })),
    [`GET ${SETTINGS_PATH}`]: jsonResponse({
      infrastructure: { email: true, telegram: true },
      version: 0,
      updatedAt: null,
    }),
    'GET /integrations/telegram': jsonResponse({ data: [] }),
    [`GET ${SMTP_PATH}`]: jsonResponse({ data: [] }),
    ...routes,
  });
}

async function openCreateDialog(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole('heading', { name: t['smtp.title'] });
  await user.click(await screen.findByRole('button', { name: t['smtp.actions.configure'] }));
  await screen.findByRole('dialog', { name: t['smtp.create.title'] });
}

async function typeConnection(user: ReturnType<typeof userEvent.setup>, withPassword: boolean) {
  await user.type(field(t['smtp.form.host']), 'smtp.example.com');
  await user.type(field(t['smtp.form.username']), 'mailer@example.com');
  if (withPassword) await user.type(field(t['smtp.form.password']), PASSWORD);
}

describe('smtp form: automatic connection check', () => {
  it('marks the details as valid by itself, without a button and without saving anything', async () => {
    const user = userEvent.setup();
    const api = setup({ [`POST ${VERIFY_PATH}`]: jsonResponse({ outcome: 'verified' }) });
    renderApp(PAGE);
    await openCreateDialog(user);

    await typeConnection(user, true);

    expect(await screen.findByText(t['smtp.verify.valid'], {}, { timeout: 4000 })).toBeVisible();
    expect(api.callsTo('POST', VERIFY_PATH)).toHaveLength(1);
    expect(api.callsTo('POST', VERIFY_PATH)[0]?.body).toEqual({
      host: 'smtp.example.com',
      port: 587,
      security: 'starttls',
      username: 'mailer@example.com',
      password: PASSWORD,
    });
    expect(api.callsTo('POST', SMTP_PATH)).toHaveLength(0);
    expect(api.callsTo('PUT', SMTP_PATH)).toHaveLength(0);
    expect(document.body.textContent).not.toContain(PASSWORD);
  });

  it('explains a failed check by its stable code, never the server text', async () => {
    const user = userEvent.setup();
    setup({ [`POST ${VERIFY_PATH}`]: jsonResponse({ outcome: 'AUTH_REJECTED' }) });
    renderApp(PAGE);
    await openCreateDialog(user);

    await typeConnection(user, true);

    expect(
      await screen.findByText(t['smtp.test.AUTH_REJECTED'], {}, { timeout: 4000 }),
    ).toBeVisible();
    expect(screen.queryByText(t['smtp.verify.valid'])).toBeNull();
  });

  it('says it could not check when the code is not a clear connection failure', async () => {
    const user = userEvent.setup();
    setup({ [`POST ${VERIFY_PATH}`]: jsonResponse({ outcome: 'SEND_FAILED' }) });
    renderApp(PAGE);
    await openCreateDialog(user);

    await typeConnection(user, true);

    expect(await screen.findByText(t['smtp.verify.failed'], {}, { timeout: 4000 })).toBeVisible();
  });

  it('does not connect anywhere until the password is typed', async () => {
    const user = userEvent.setup();
    const api = setup({ [`POST ${VERIFY_PATH}`]: jsonResponse({ outcome: 'verified' }) });
    renderApp(PAGE);
    await openCreateDialog(user);

    await typeConnection(user, false);
    await new Promise((resolve) => setTimeout(resolve, SMTP_VERIFY_DELAY_MS + 300));

    expect(api.callsTo('POST', VERIFY_PATH)).toHaveLength(0);
    expect(screen.queryByText(t['smtp.verify.valid'])).toBeNull();
  });
});

describe('useSmtpVerification', () => {
  const REQUEST = {
    host: 'smtp.example.com',
    port: 587,
    security: 'starttls' as const,
    username: 'mailer@example.com',
    password: PASSWORD,
  };

  it('stays silent when the person cancelled the identity check', async () => {
    const cancelled = new ApiError({ status: 403, code: 'AUTHZ.REAUTH_REQUIRED', title: 'Reauth' });
    markReauthCancelled(cancelled);
    const spy = vi.spyOn(integrationsApi, 'verifySmtpConnection').mockRejectedValue(cancelled);
    const { result } = renderHook(() => useSmtpVerification(REQUEST));

    expect(result.current.state).toBe('checking');
    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(result.current.state).toBe('idle');
    });
    spy.mockRestore();
  });

  it('reports an unexpected error as a failed check', async () => {
    const spy = vi
      .spyOn(integrationsApi, 'verifySmtpConnection')
      .mockRejectedValue(new ApiError({ status: 500, code: 'INTERNAL', title: 'Boom' }));
    const { result } = renderHook(() => useSmtpVerification(REQUEST));

    await waitFor(() => {
      expect(result.current).toEqual({ state: 'failed', outcome: 'UNAVAILABLE' });
    });
    spy.mockRestore();
  });

  it('does nothing without a request', () => {
    const spy = vi.spyOn(integrationsApi, 'verifySmtpConnection');
    const { result } = renderHook(() => useSmtpVerification(null));
    expect(result.current.state).toBe('idle');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
