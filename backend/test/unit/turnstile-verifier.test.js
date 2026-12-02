const { createTurnstileVerifier } = require('../../src/lib/adapters/turnstileVerifier');

describe('FR-79h: Turnstile challenge verifier', () => {
  test('verified and not verified responses', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ status: 200, json: async () => ({ success: true }) });
    const verifier = createTurnstileVerifier({ secret: 'test-secret', fetchImpl });
    await expect(verifier.verify({ token: 'token', ip: '203.0.113.10' })).resolves.toEqual({ verified: true, source: 'turnstile' });
    fetchImpl.mockResolvedValue({ status: 200, json: async () => ({ success: false }) });
    await expect(verifier.verify({ token: 'bad', ip: '203.0.113.10' })).resolves.toEqual({ verified: false, source: 'turnstile' });
  });

  test('network failure fails closed and secret is absent from output', async () => {
    const verifier = createTurnstileVerifier({ secret: 'super-secret-test-key', fetchImpl: jest.fn().mockRejectedValue(new Error('super-secret-test-key')) });
    const result = await verifier.verify({ token: 'token', ip: '203.0.113.10' });
    expect(result).toEqual({ verified: false, source: 'turnstile' });
    expect(JSON.stringify(result)).not.toContain('super-secret-test-key');
  });

  test('non-success HTTP fails closed', async () => {
    const verifier = createTurnstileVerifier({ secret: 'test-secret', fetchImpl: jest.fn().mockResolvedValue({ status: 503 }) });
    await expect(verifier.verify({ token: 'token' })).resolves.toEqual({ verified: false, source: 'turnstile' });
  });
});
