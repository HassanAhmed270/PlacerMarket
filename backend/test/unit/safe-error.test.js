const { sanitizeStartupDetail } = require('../../src/lib/safeError');

describe('FR-79h: startup error details are sanitized', () => {
  test('redacts the full email address before host redaction', () => {
    const detail = sanitizeStartupDetail('login failed for me@example.com');

    expect(detail).not.toContain('me');
    expect(detail).toContain('<redacted>');
  });
});
