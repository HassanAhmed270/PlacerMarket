const { sanitizeStartupDetail } = require('../../src/lib/safeError');

describe('FR-79h: startup error details are sanitized', () => {
  test('redacts the full email address before host redaction', () => {
    const detail = sanitizeStartupDetail('login failed for me@example.com');

    expect(detail).not.toContain('me');
    expect(detail).toContain('<redacted>');
  });

  test('preserves schema-qualified identifiers while redacting hosts and credentials', () => {
    const detail = sanitizeStartupDetail(
      'permission denied for pgboss.job and public.users at postgres://user:password@db.example.com'
    );

    expect(detail).toContain('pgboss.job');
    expect(detail).toContain('public.users');
    expect(detail).not.toContain('db.example.com');
    expect(detail).not.toContain('password');
    expect(detail).not.toContain('user:');
  });
});
