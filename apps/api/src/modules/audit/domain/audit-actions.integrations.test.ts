import { describe, expect, it } from 'vitest';

import { sanitizeMetadata } from './audit-actions.js';

describe('audit metadata allowlist for integrations', () => {
  it('accepts the documented fields of each integration action', () => {
    expect(sanitizeMetadata('integration.created', { kind: 'telegram_infra' })).toEqual({
      kind: 'telegram_infra',
    });
    expect(
      sanitizeMetadata('integration.secret_rotated', {
        kind: 'sms_pull',
        field: 'api_key',
        secretVersion: 2,
      }),
    ).toEqual({ kind: 'sms_pull', field: 'api_key', secretVersion: 2 });
    expect(
      sanitizeMetadata('integration.test_sent', { kind: 'telegram_security', outcome: 'sent' }),
    ).toEqual({ kind: 'telegram_security', outcome: 'sent' });
    expect(
      sanitizeMetadata('integration.alert_settings_updated', {
        infraEmail: true,
        infraTelegram: false,
        version: 2,
      }),
    ).toEqual({ infraEmail: true, infraTelegram: false, version: 2 });
  });

  it('accepts the documented fields of the recipient actions of the security channel', () => {
    expect(sanitizeMetadata('integration.recipient_link_started', { replacedLink: true })).toEqual({
      replacedLink: true,
    });
    expect(sanitizeMetadata('integration.recipient_unlinked', { self: false })).toEqual({
      self: false,
    });
    expect(
      sanitizeMetadata('integration.recipient_events_updated', { eventCodes: 'totp_exported' }),
    ).toEqual({ eventCodes: 'totp_exported' });
  });

  it.each([
    ['integration.recipient_link_started', 'code'],
    ['integration.recipient_linked', 'chatId'],
    ['integration.recipient_unlinked', 'chatId'],
    ['integration.recipient_events_updated', 'codeHash'],
    ['integration.created', 'botToken'],
    ['integration.updated', 'chatId'],
    ['integration.secret_rotated', 'value'],
    ['integration.archived', 'config'],
    ['integration.test_sent', 'responseBody'],
    ['integration.alert_settings_updated', 'chatId'],
  ])('rejects the field %s.%s so a secret cannot reach the audit trail', (action, field) => {
    expect(() => sanitizeMetadata(action, { [field]: 'x' })).toThrow(
      expect.objectContaining({ code: 'AUDIT.METADATA_FIELD_NOT_ALLOWED' }) as Error,
    );
  });
});
