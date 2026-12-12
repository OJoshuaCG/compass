import { describe, expect, it } from 'vitest';

import { buildAccessRequest, extractAccountId } from './request-form';

const ACCOUNT_ID = '33333333-3333-4333-8333-333333333331';

describe('extractAccountId', () => {
  it('accepts the bare identifier, trimmed and lowercased', () => {
    expect(extractAccountId(`  ${ACCOUNT_ID.toUpperCase()}  `)).toBe(ACCOUNT_ID);
  });

  it('takes the identifier from a pasted link, with or without a trailing path or query', () => {
    expect(extractAccountId(`https://compass.example.com/accounts/${ACCOUNT_ID}`)).toBe(ACCOUNT_ID);
    expect(extractAccountId(`https://compass.example.com/accounts/${ACCOUNT_ID}/shares?x=1`)).toBe(
      ACCOUNT_ID,
    );
    expect(extractAccountId(`/accounts/${ACCOUNT_ID}#top`)).toBe(ACCOUNT_ID);
  });

  it('rejects text without an account identifier', () => {
    expect(extractAccountId('')).toBeUndefined();
    expect(extractAccountId('Nómina')).toBeUndefined();
    expect(extractAccountId('https://compass.example.com/accounts/no-es-uuid')).toBeUndefined();
    // Un uuid que no cuelga de /accounts/ (por ejemplo, el de una persona) no es una cuenta.
    expect(extractAccountId(`https://compass.example.com/users/${ACCOUNT_ID}`)).toBeUndefined();
    expect(extractAccountId(`${ACCOUNT_ID}-extra`)).toBeUndefined();
  });
});

describe('buildAccessRequest', () => {
  const valid = {
    accountText: `/accounts/${ACCOUNT_ID}`,
    level: 'VIEW' as const,
    durationMinutes: 240,
    reason: '  Auditoría trimestral  ',
  };

  it('builds the body with the trimmed reason', () => {
    expect(buildAccessRequest(valid)).toEqual({
      ok: true,
      request: {
        accountId: ACCOUNT_ID,
        level: 'VIEW',
        durationMinutes: 240,
        reason: 'Auditoría trimestral',
      },
    });
  });

  it('flags an unreadable account and a reason out of range', () => {
    expect(buildAccessRequest({ ...valid, accountText: 'x' })).toEqual({
      ok: false,
      error: 'accountInvalid',
    });
    expect(buildAccessRequest({ ...valid, reason: 'corto' })).toEqual({
      ok: false,
      error: 'reasonInvalid',
    });
    expect(buildAccessRequest({ ...valid, reason: 'a'.repeat(501) })).toEqual({
      ok: false,
      error: 'reasonInvalid',
    });
  });
});
