const { dateOnly } = require('../../src/modules/sellerPayouts.service');

describe('FR-48: payout DATE formatting', () => {
  test('formats an ISO UTC midnight Date as the UTC calendar date', () => {
    expect(dateOnly(new Date('2026-11-16T00:00:00Z'))).toBe('2026-11-16');
  });

  test('formats an ISO UTC late-evening Date as the UTC calendar date', () => {
    expect(dateOnly(new Date('2026-11-16T23:59:00Z'))).toBe('2026-11-16');
  });

  test('formats a YYYY-MM-DD string', () => {
    expect(dateOnly('2026-11-16')).toBe('2026-11-16');
  });

  test('returns null for null and undefined', () => {
    expect(dateOnly(null)).toBeNull();
    expect(dateOnly(undefined)).toBeNull();
  });
});
