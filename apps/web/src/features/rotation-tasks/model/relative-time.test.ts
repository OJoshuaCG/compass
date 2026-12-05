import { describe, expect, it } from 'vitest';

import { formatRelativeDistance } from './relative-time';

const NOW = new Date('2026-12-01T12:00:00.000Z');

describe('formatRelativeDistance', () => {
  it('counts days for a deadline that is days away, in the future and in the past', () => {
    expect(formatRelativeDistance('2026-12-04T12:00:00.000Z', NOW, 'en-US')).toBe('in 3 days');
    expect(formatRelativeDistance('2026-11-29T12:00:00.000Z', NOW, 'en-US')).toBe('2 days ago');
  });

  it('counts hours under a day and minutes under an hour', () => {
    expect(formatRelativeDistance('2026-12-01T17:00:00.000Z', NOW, 'en-US')).toBe('in 5 hours');
    expect(formatRelativeDistance('2026-12-01T11:30:00.000Z', NOW, 'en-US')).toBe('30 minutes ago');
  });

  it('truncates instead of rounding up, so the margin is never overstated', () => {
    expect(formatRelativeDistance('2026-12-02T11:59:00.000Z', NOW, 'en-US')).toBe('in 23 hours');
  });

  it('follows the locale', () => {
    expect(formatRelativeDistance('2026-12-04T12:00:00.000Z', NOW, 'es-MX')).toBe(
      'dentro de 3 días',
    );
  });

  it('returns the raw text when the date is not valid, instead of breaking the screen', () => {
    expect(formatRelativeDistance('not-a-date', NOW, 'en-US')).toBe('not-a-date');
  });
});
