import { describe, expect, it } from 'vitest';

import { parseLinkCodeMessage } from './alert-recipient.js';

const CODE = 'ab'.repeat(16);

describe('parseLinkCodeMessage', () => {
  it.each([
    [`/start ${CODE}`, CODE],
    [`/start@compass_bot ${CODE}`, CODE],
    [`  /start   ${CODE}  `, CODE],
    [CODE, CODE],
    [`/start ${CODE.toUpperCase()}`, CODE],
  ])('reconoce %j', (text, expected) => {
    expect(parseLinkCodeMessage(text)).toBe(expected);
  });

  it.each([
    '',
    '/start',
    '/start corto',
    `/start ${CODE}0`,
    `/start ${'g'.repeat(32)}`,
    `hola ${CODE}`,
    `/help ${CODE}`,
    `${CODE}\n/start ${CODE}`,
  ])('ignora %j', (text) => {
    expect(parseLinkCodeMessage(text)).toBeNull();
  });
});
