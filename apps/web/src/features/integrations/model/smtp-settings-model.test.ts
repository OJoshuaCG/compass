import { describe, expect, it } from 'vitest';

import { buildSmtpVerifyRequest } from './smtp-settings-model';

const COMPLETE = {
  host: 'smtp.example.com',
  port: '587',
  security: 'starttls' as const,
  username: 'mailer@example.com',
  password: 'secret-pass',
};

describe('buildSmtpVerifyRequest', () => {
  it('builds the request once everything is complete', () => {
    expect(buildSmtpVerifyRequest(COMPLETE)).toEqual({
      host: 'smtp.example.com',
      port: 587,
      security: 'starttls',
      username: 'mailer@example.com',
      password: 'secret-pass',
    });
  });

  it('trims host and user but keeps the password exactly as typed', () => {
    const request = buildSmtpVerifyRequest({
      ...COMPLETE,
      host: ' smtp.example.com ',
      username: ' mailer@example.com ',
      password: ' pass ',
    });
    expect(request).toMatchObject({
      host: 'smtp.example.com',
      username: 'mailer@example.com',
      password: ' pass ',
    });
  });

  it.each([
    ['no password', { password: '' }],
    ['no user', { username: '  ' }],
    ['a host still being typed', { host: 'smtp' }],
    ['a host with a path or port', { host: 'smtp.example.com:587' }],
    ['an empty host', { host: '' }],
    ['a port that is not a number', { port: 'abc' }],
    ['an empty port', { port: '' }],
    ['a port out of range', { port: '70000' }],
  ])('builds nothing with %s', (_label, change) => {
    expect(buildSmtpVerifyRequest({ ...COMPLETE, ...change })).toBeNull();
  });
});
