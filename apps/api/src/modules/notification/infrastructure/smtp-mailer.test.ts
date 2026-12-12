import { describe, expect, it, vi } from 'vitest';

import { renderInvitationEmail } from '../application/render-invitation-email.js';
import { SmtpMailer } from './smtp-mailer.js';
import type { MailTransport, SmtpOptions } from './smtp-mailer.js';

const options: SmtpOptions = {
  host: 'mail.example.com',
  port: 587,
  security: 'starttls',
  user: 'no-reply@example.com',
  password: 'secret-value',
  from: 'Compass <no-reply@example.com>',
  baseUrl: 'https://iam.example.com',
};
const message = {
  to: 'guest@example.com',
  token: 'tok+/=secret',
  expiresAt: new Date('2026-11-01T15:30:00Z'),
  locale: 'es-MX' as const,
};

describe('renderInvitationEmail', () => {
  it('puts the token only in the link fragment, encoded, in both text and HTML', () => {
    const email = renderInvitationEmail(message, options.baseUrl);
    const link = 'https://iam.example.com/invitation#token=tok%2B%2F%3Dsecret';
    expect(email.text).toContain(link);
    expect(email.html).toContain(link);
    expect(email.subject).not.toContain('tok');
  });

  it('is written in the recipient language and states the UTC expiry', () => {
    const es = renderInvitationEmail(message, options.baseUrl);
    const en = renderInvitationEmail({ ...message, locale: 'en-US' }, options.baseUrl);
    expect(es.subject).toBe('Te invitaron a Compass');
    expect(en.subject).toBe('You have been invited to Compass');
    expect(es.text).toContain('UTC');
    expect(en.text).toContain('2026');
  });

  it('is a formal HTML document with a call-to-action button and the link as plain text too', () => {
    const email = renderInvitationEmail(message, options.baseUrl);
    const link = 'https://iam.example.com/invitation#token=tok%2B%2F%3Dsecret';
    expect(email.html.startsWith('<!doctype html>')).toBe(true);
    expect(email.html).toContain('Aceptar invitación');
    expect(email.html).toContain(`<a href="${link}" style=`);
    expect(email.html.split(link).length - 1).toBeGreaterThanOrEqual(3);
    expect(email.text).toContain('1. Abre el enlace de este mensaje.');
  });

  it('shows the Compass logo as an inline attachment, never as an external image', () => {
    const email = renderInvitationEmail(message, options.baseUrl);
    expect(email.html).toContain('<img src="cid:compass-logo"');
    expect(email.html).not.toMatch(/<img[^>]+src="https?:/);
    expect(email.attachments).toHaveLength(1);
    const logo = email.attachments?.[0];
    expect(logo).toMatchObject({
      cid: 'compass-logo',
      contentType: 'image/png',
      contentDisposition: 'inline',
    });
    // Firma de un PNG: el adjunto es una imagen real, no un texto base64 sin decodificar.
    expect(logo?.content.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });

  it('renders the English copy in the same layout', () => {
    const email = renderInvitationEmail({ ...message, locale: 'en-US' }, options.baseUrl);
    expect(email.html).toContain('Accept invitation');
    expect(email.html).toContain('Welcome to Compass');
    expect(email.html).not.toContain('Aceptar');
  });

  it('escapes anything that goes into the HTML body', () => {
    const email = renderInvitationEmail(
      { ...message, token: '"><script>x</script>' },
      options.baseUrl,
    );
    expect(email.html).not.toContain('<script>');
  });
});

describe('SmtpMailer', () => {
  it('sends the rendered message from the configured sender to the guest', async () => {
    const sendMail = vi.fn<MailTransport['sendMail']>().mockResolvedValue(undefined);
    await new SmtpMailer(options, 'production', { sendMail }).sendInvitation(message);

    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0]?.[0]).toMatchObject({
      from: 'Compass <no-reply@example.com>',
      to: 'guest@example.com',
      subject: 'Te invitaron a Compass',
      attachments: [{ cid: 'compass-logo' }],
    });
  });

  it('hides the provider error: it may quote the recipient or the token', async () => {
    const sendMail = vi
      .fn<MailTransport['sendMail']>()
      .mockRejectedValue(new Error('550 rejected guest@example.com body tok+/=secret'));
    const failure = await new SmtpMailer(options, 'production', { sendMail })
      .sendInvitation(message)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toBe('Error: Mail delivery failed');
    expect((failure as Error).cause).toBeUndefined();
  });

  it('sends the reveal limit alert to the Root and hides the provider error', async () => {
    const alert = {
      to: 'root@example.com',
      locale: 'en-US' as const,
      actorDisplayName: 'Sofia',
      limitPerHour: 30,
      revealedInWindow: 30,
      windowMinutes: 60,
      occurredAt: new Date('2026-03-04T15:30:00Z'),
    };
    const sendMail = vi.fn<MailTransport['sendMail']>().mockResolvedValue(undefined);
    await new SmtpMailer(options, 'production', { sendMail }).sendRevealLimitAlert(alert);

    expect(sendMail.mock.calls[0]?.[0]).toMatchObject({
      from: 'Compass <no-reply@example.com>',
      to: 'root@example.com',
      subject: 'Alert: a person reached the password reveal limit',
    });

    const failingSend = vi
      .fn<MailTransport['sendMail']>()
      .mockRejectedValue(new Error('550 rejected root@example.com'));
    const failure = await new SmtpMailer(options, 'production', { sendMail: failingSend })
      .sendRevealLimitAlert(alert)
      .catch((error: unknown) => error);
    expect(String(failure)).toBe('Error: Mail delivery failed');
  });

  it('sends the pending second factor notice to the registrant and hides the provider error', async () => {
    const notice = {
      to: 'luis@example.com',
      locale: 'es-MX' as const,
      recipientDisplayName: 'Luis',
      registeredAt: new Date('2026-03-04T15:30:00Z'),
    };
    const sendMail = vi.fn<MailTransport['sendMail']>().mockResolvedValue(undefined);
    await new SmtpMailer(options, 'production', { sendMail }).sendPendingTotpNotice(notice);

    expect(sendMail.mock.calls[0]?.[0]).toMatchObject({
      from: 'Compass <no-reply@example.com>',
      to: 'luis@example.com',
      subject: 'Tu segundo factor sigue sin confirmarse',
    });

    const failingSend = vi
      .fn<MailTransport['sendMail']>()
      .mockRejectedValue(new Error('550 rejected luis@example.com'));
    const failure = await new SmtpMailer(options, 'production', { sendMail: failingSend })
      .sendPendingTotpNotice(notice)
      .catch((error: unknown) => error);
    expect(String(failure)).toBe('Error: Mail delivery failed');
  });

  it('sends the rank change notice to the affected person and hides the provider error', async () => {
    const notice = {
      to: 'luis@example.com',
      locale: 'es-MX' as const,
      changedByDisplayName: 'Ana',
      fromRank: 3 as const,
      toRank: 2 as const,
      changedAt: new Date('2026-03-04T15:30:00Z'),
    };
    const sendMail = vi.fn<MailTransport['sendMail']>().mockResolvedValue(undefined);
    await new SmtpMailer(options, 'production', { sendMail }).sendRankChangeNotice(notice);

    expect(sendMail.mock.calls[0]?.[0]).toMatchObject({
      from: 'Compass <no-reply@example.com>',
      to: 'luis@example.com',
      subject: 'Cambió tu rango en la plataforma',
    });

    const failingSend = vi
      .fn<MailTransport['sendMail']>()
      .mockRejectedValue(new Error('550 rejected luis@example.com'));
    const failure = await new SmtpMailer(options, 'production', { sendMail: failingSend })
      .sendRankChangeNotice(notice)
      .catch((error: unknown) => error);
    expect(String(failure)).toBe('Error: Mail delivery failed');
    expect((failure as Error).cause).toBeUndefined();
  });

  it('sends the offboarding notice and hides the provider error and the recipient on failure', async () => {
    const notice = {
      to: 'luis@example.com',
      locale: 'es-MX' as const,
      kind: 'report' as const,
      leaverDisplayName: 'Persona Baja',
      accountCount: 0,
      report: { assignedAccountCount: 1, unassignedAccountCount: 0, rotationTaskCount: 2 },
      occurredAt: new Date('2026-11-04T15:30:00Z'),
    };
    const sendMail = vi.fn<MailTransport['sendMail']>().mockResolvedValue(undefined);
    await new SmtpMailer(options, 'production', { sendMail }).sendOffboardingNotice(notice);

    expect(sendMail.mock.calls[0]?.[0]).toMatchObject({
      from: 'Compass <no-reply@example.com>',
      to: 'luis@example.com',
      subject: 'Resumen de la baja',
    });

    const failingSend = vi
      .fn<MailTransport['sendMail']>()
      .mockRejectedValue(new Error('550 rejected luis@example.com'));
    const failure = await new SmtpMailer(options, 'production', { sendMail: failingSend })
      .sendOffboardingNotice(notice)
      .catch((error: unknown) => error);
    expect(String(failure)).toBe('Error: Mail delivery failed');
    expect((failure as Error).cause).toBeUndefined();
  });

  it('refuses to run without TLS in production, and allows it only for local tests', () => {
    const plain = { ...options, security: 'none' as const };
    expect(() => new SmtpMailer(plain, 'production')).toThrow(/TLS/);
    expect(() => new SmtpMailer(plain, 'test', { sendMail: vi.fn() })).not.toThrow();
  });
});
