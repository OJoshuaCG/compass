/**
 * SENSIBLE (ruta protegida: identidad). Esta prueba la debe revisar una persona.
 * Aviso por correo de un inicio de sesión desde un navegador nuevo (COD-23): un navegador es nuevo si no trae la
 * cookie `__Host-device`. El alta del 2FA marca el navegador sin avisar; un inicio de sesión completo desde un
 * navegador sin la cookie encola un solo aviso, sin datos del dispositivo.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { STRONG_PASSWORD, TestClient, enroll, freshTotp, startEnvironment } from './support/e2e.js';
import type { E2eEnvironment } from './support/e2e.js';

let env: E2eEnvironment;

beforeAll(async () => {
  env = await startEnvironment(inject('adminUrl'));
});

afterAll(async () => {
  await env.close();
});

let nextIp = 70;
const freshIp = (): string => `203.0.113.${String(nextIp++)}`;

async function newPerson(slug: string) {
  const organization = await env.bootstrapOrganization({
    slug,
    rootEmail: `root@${slug}.test`,
    rootName: 'Ada Lovelace',
  });
  const browser = new TestClient(env, freshIp());
  await browser.post('/auth/login', { email: `root@${slug}.test`, password: STRONG_PASSWORD });
  const enrolled = await enroll(env, browser);
  return { ...organization, email: `root@${slug}.test`, browser, enrolled };
}

/** Inicio de sesión completo con contraseña y código desde el navegador dado (con sus cookies). */
async function signInFrom(browser: TestClient, email: string, secret: string): Promise<void> {
  expect((await browser.post('/auth/login', { email, password: STRONG_PASSWORD })).status).toBe(
    200,
  );
  expect(
    (await browser.post('/auth/mfa/verify', { code: freshTotp(secret, env.clock) })).status,
  ).toBe(204);
}

async function newDeviceNotices(userId: string) {
  const { rows } = await env.db.admin.query<{ payload: Record<string, unknown> }>(
    `select payload from outbox_events
      where type = 'user.security_notice' and payload->>'userId' = $1 and payload->>'kind' = 'new_device'`,
    [userId],
  );
  return rows;
}

describe('new browser notice (COD-23)', () => {
  it('signing up the second factor marks the browser without announcing the person’s own first sign-in', async () => {
    const person = await newPerson('nd-first');

    expect(person.browser.deviceCookie).not.toBeNull();
    expect(await newDeviceNotices(person.rootUserId)).toHaveLength(0);
  });

  it('signing in again from the same browser does not warn', async () => {
    const person = await newPerson('nd-same');
    await person.browser.post('/auth/logout');

    await signInFrom(person.browser, person.email, person.enrolled.secret);

    expect(await newDeviceNotices(person.rootUserId)).toHaveLength(0);
  });

  // SENSIBLE (revisión humana): si alguien más entra con la contraseña y el código desde otro navegador, la
  // persona debe enterarse. Es la única señal que tiene.
  it('signing in from a browser without the cookie queues exactly one notice with no device data, then marks it', async () => {
    const person = await newPerson('nd-new');
    const otherBrowser = new TestClient(env, freshIp());

    await signInFrom(otherBrowser, person.email, person.enrolled.secret);

    const notices = await newDeviceNotices(person.rootUserId);
    expect(notices).toHaveLength(1);
    expect(Object.keys(notices[0]?.payload ?? {}).sort()).toEqual(['kind', 'occurredAt', 'userId']);
    expect(otherBrowser.deviceCookie).not.toBeNull();

    // El mismo navegador, otra vez: ya no es nuevo.
    await otherBrowser.post('/auth/logout');
    await signInFrom(otherBrowser, person.email, person.enrolled.secret);
    expect(await newDeviceNotices(person.rootUserId)).toHaveLength(1);
  });

  it('an empty device cookie counts as a new browser', async () => {
    const person = await newPerson('nd-empty');
    const otherBrowser = new TestClient(env, freshIp());
    otherBrowser.deviceCookie = '';

    await signInFrom(otherBrowser, person.email, person.enrolled.secret);

    expect(await newDeviceNotices(person.rootUserId)).toHaveLength(1);
  });

  it('the device cookie is HttpOnly, Secure, SameSite=Lax and long-lived, with no personal data', async () => {
    const person = await newPerson('nd-flags');
    const otherBrowser = new TestClient(env, freshIp());
    await otherBrowser.post('/auth/login', { email: person.email, password: STRONG_PASSWORD });

    await otherBrowser.post('/auth/mfa/verify', {
      code: freshTotp(person.enrolled.secret, env.clock),
    });

    const device = otherBrowser.lastSetCookies.find((cookie) => cookie.name === '__Host-device');
    expect(device).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
    expect(device?.maxAge).toBeGreaterThan(300 * 24 * 60 * 60);
    expect(device?.value).not.toContain(person.email);
    expect(device?.value).not.toContain(person.rootUserId);
  });

  it('a recovery code keeps its own notice and does not add the new-browser one', async () => {
    const person = await newPerson('nd-recovery');
    const otherBrowser = new TestClient(env, freshIp());
    await otherBrowser.post('/auth/login', { email: person.email, password: STRONG_PASSWORD });

    const code = person.enrolled.recoveryCodes[0] ?? '';
    expect((await otherBrowser.post('/auth/mfa/recovery', { code })).status).toBe(204);

    // El código solo marca el navegador: un inicio de sesión posterior desde él ya no avisa de nada nuevo.
    expect(otherBrowser.deviceCookie).not.toBeNull();
    await otherBrowser.post('/auth/logout');
    await signInFrom(otherBrowser, person.email, person.enrolled.secret);

    expect(await newDeviceNotices(person.rootUserId)).toHaveLength(0);
    expect(
      env.mailer.notices.filter((notice) => notice.kind === 'recovery_code_used'),
    ).toHaveLength(1);
  });
});
