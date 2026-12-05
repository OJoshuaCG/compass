import { describe, expect, it } from 'vitest';

import { eventCategory, shortHash } from './audit-event-kind';

describe('eventCategory', () => {
  it.each([
    ['credential.revealed', 'reveal'],
    ['user.invitation_link_revealed', 'reveal'],
    ['credential.totp_code_issued', 'totp'],
    ['share.granted', 'share'],
    ['user.invited', 'people'],
    ['group.member_added', 'people'],
    ['auth.passkey_login', 'session'],
  ] as const)('groups %s as %s when it succeeded', (action, category) => {
    expect(eventCategory({ action, outcome: 'success' })).toBe(category);
  });

  it('presents any denial or failure as denied, whatever the action', () => {
    expect(eventCategory({ action: 'credential.revealed', outcome: 'denied' })).toBe('denied');
    expect(eventCategory({ action: 'auth.login_failed', outcome: 'failure' })).toBe('denied');
  });

  it('returns undefined for an action without a group', () => {
    expect(eventCategory({ action: 'account.created', outcome: 'success' })).toBeUndefined();
    expect(eventCategory({ action: 'something.new', outcome: 'success' })).toBeUndefined();
  });
});

describe('shortHash', () => {
  it('keeps both ends of the hash', () => {
    expect(shortHash('a91f07c2e8d4b31f6a0e95c7')).toBe('a91f…95c7');
  });
});
