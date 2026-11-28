import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createTransport: vi.fn(),
  verify: vi.fn<() => Promise<unknown>>(),
  sendMail: vi.fn<() => Promise<unknown>>(),
}));
vi.mock('nodemailer', () => ({ createTransport: mocks.createTransport }));

import { NodemailerSmtpTestSender } from './nodemailer-smtp-test-sender.js';
import type { HostResolver } from './guarded-https-client.js';

const INPUT = {
  connection: {
    host: 'smtp.example.com',
    port: 587,
    security: 'starttls' as const,
    username: 'mailer@example.com',
    fromAddress: 'no-reply@example.com',
  },
  password: 'secret-password',
  recipient: 'no-reply@example.com',
};

describe('NodemailerSmtpTestSender', () => {
  it('reports a blocked host by code without opening any connection', async () => {
    const guard: HostResolver = {
      resolve: () => Promise.resolve({ ok: false, code: 'HOST_NOT_ALLOWED' }),
    };
    await expect(new NodemailerSmtpTestSender(guard).send(INPUT)).resolves.toEqual({
      ok: false,
      code: 'HOST_NOT_ALLOWED',
    });
  });

  it('reports an unresolved host by code', async () => {
    const guard: HostResolver = {
      resolve: () => Promise.resolve({ ok: false, code: 'HOST_UNRESOLVED' }),
    };
    await expect(new NodemailerSmtpTestSender(guard).send(INPUT)).resolves.toEqual({
      ok: false,
      code: 'HOST_UNRESOLVED',
    });
  });

  it('verifies without a connection when the host is blocked, reporting the code only', async () => {
    const guard: HostResolver = {
      resolve: () => Promise.resolve({ ok: false, code: 'HOST_NOT_ALLOWED' }),
    };
    await expect(
      new NodemailerSmtpTestSender(guard).verify({
        connection: {
          host: INPUT.connection.host,
          port: INPUT.connection.port,
          security: INPUT.connection.security,
          username: INPUT.connection.username,
        },
        password: INPUT.password,
      }),
    ).resolves.toEqual({ ok: false, code: 'HOST_NOT_ALLOWED' });
  });
});

describe('NodemailerSmtpTestSender.verify with an allowed host', () => {
  const VERIFY_INPUT = {
    connection: {
      host: INPUT.connection.host,
      port: INPUT.connection.port,
      security: INPUT.connection.security,
      username: INPUT.connection.username,
    },
    password: INPUT.password,
  };
  const allowed: HostResolver = {
    resolve: () => Promise.resolve({ ok: true, address: '203.0.113.10' }),
  };

  beforeEach(() => {
    mocks.createTransport.mockReset();
    mocks.verify.mockReset();
    mocks.sendMail.mockReset();
    mocks.createTransport.mockReturnValue({ verify: mocks.verify, sendMail: mocks.sendMail });
  });

  it('connects to the validated IP, keeps the name for the certificate and sends no mail', async () => {
    mocks.verify.mockResolvedValue(true);
    await expect(new NodemailerSmtpTestSender(allowed).verify(VERIFY_INPUT)).resolves.toEqual({
      ok: true,
    });
    const options = mocks.createTransport.mock.calls[0]?.[0] as unknown as {
      host: string;
      requireTLS: boolean;
      tls: { servername: string; rejectUnauthorized: boolean };
    };
    expect(options.host).toBe('203.0.113.10');
    expect(options.requireTLS).toBe(true);
    expect(options.tls).toMatchObject({ servername: 'smtp.example.com', rejectUnauthorized: true });
    expect(mocks.verify).toHaveBeenCalledTimes(1);
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it.each([
    ['EAUTH', 'AUTH_REJECTED'],
    ['ETIMEDOUT', 'TIMEOUT'],
    ['ECONNECTION', 'CONNECTION_FAILED'],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'TLS_FAILED'],
  ])('translates the transport error %s to the stable code %s', async (code, expected) => {
    mocks.verify.mockRejectedValue(
      Object.assign(new Error('535 mailer@example.com: bad password for smtp.example.com'), {
        code,
      }),
    );
    const result = await new NodemailerSmtpTestSender(allowed).verify(VERIFY_INPUT);
    expect(result).toEqual({ ok: false, code: expected });
    expect(JSON.stringify(result)).not.toContain('mailer@example.com');
  });

  it('never reaches the network when the guard refuses the host', async () => {
    const blocked: HostResolver = {
      resolve: () => Promise.resolve({ ok: false, code: 'HOST_NOT_ALLOWED' }),
    };
    await new NodemailerSmtpTestSender(blocked).verify(VERIFY_INPUT);
    expect(mocks.createTransport).not.toHaveBeenCalled();
    expect(mocks.verify).not.toHaveBeenCalled();
  });
});
