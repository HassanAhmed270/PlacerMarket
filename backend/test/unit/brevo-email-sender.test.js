const { createBrevoEmailSender } = require('../../src/lib/adapters/brevoEmailSender');
const { createEmailSender } = require('../../src/lib/adapters/emailSender');

function createSender(fetchImpl, overrides = {}) {
  const apiKey = ['brevo', 'test', 'key'].join('-');
  return createBrevoEmailSender({
    apiKey,
    from: 'Poshaak <no-reply@poshaak.test>',
    fetchImpl,
    ...overrides,
  });
}

describe('FR-83e: Brevo live email sender', () => {
  test('sends a single recipient with the documented sender and textContent body', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ status: 201 });
    const sender = createSender(fetchImpl);
    await expect(sender.send({
      to: 'buyer@example.test',
      subject: 'Test subject',
      text: 'Test body',
    })).resolves.toEqual({ accepted: true });

    const [url, options] = fetchImpl.mock.calls[0];
    expect(sender.kind).toBe('live');
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(options.method).toBe('POST');
    expect(options.headers['api-key']).toBe(['brevo', 'test', 'key'].join('-'));
    expect(JSON.parse(options.body)).toEqual({
      sender: { name: 'Poshaak', email: 'no-reply@poshaak.test' },
      to: [{ email: 'buyer@example.test' }],
      subject: 'Test subject',
      textContent: 'Test body',
    });
  });

  test('parses a bare EMAIL_FROM as an address without a sender name', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ status: 200 });
    const sender = createSender(fetchImpl, { from: 'alerts@poshaak.test' });
    await sender.send({ to: 'buyer@example.test', subject: 'Test', text: 'Body' });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).sender).toEqual({ email: 'alerts@poshaak.test' });
  });

  test('classifies 429 as retryable and 400/401 as non-retryable', async () => {
    for (const [statusCode, retryable] of [[429, true], [400, false], [401, false]]) {
      const sender = createSender(jest.fn().mockResolvedValue({ status: statusCode }));
      await expect(sender.send({ to: 'buyer@example.test', subject: 'Test', text: 'Body' }))
        .rejects.toMatchObject({ retryable, statusCode });
    }
  });

  test('classifies server errors as retryable', async () => {
    const sender = createSender(jest.fn().mockResolvedValue({ status: 503 }));
    await expect(sender.send({ to: 'buyer@example.test', subject: 'Test', text: 'Body' }))
      .rejects.toMatchObject({ retryable: true, statusCode: 503 });
  });

  test('classifies timeouts as retryable and does not expose a provider key in errors', async () => {
    const apiKey = ['brevo', 'private', 'fixture'].join('-');
    const timedOut = createSender((_url, { signal }) => new Promise((_resolve, reject) => {
      const abort = () => reject(Object.assign(new Error(apiKey), { name: 'AbortError' }));
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    }), { apiKey, timeoutMs: 5 });
    let timeoutError;
    try {
      await timedOut.send({ to: 'buyer@example.test', subject: 'Test', text: 'Body' });
    } catch (error) {
      timeoutError = error;
    }
    expect(timeoutError).toMatchObject({ retryable: true });
    expect(timeoutError.message).not.toContain(apiKey);

    const networkFailure = createSender(jest.fn().mockRejectedValue(new Error(apiKey)), { apiKey });
    let networkError;
    try {
      await networkFailure.send({ to: 'buyer@example.test', subject: 'Test', text: 'Body' });
    } catch (error) {
      networkError = error;
    }
    expect(networkError).toMatchObject({ retryable: true });
    expect(networkError.message).not.toContain(apiKey);
  });

  test('rejects malformed EMAIL_FROM before calling the provider', () => {
    const fetchImpl = jest.fn();
    expect(() => createSender(fetchImpl, { from: 'not-an-email' })).toThrow('EMAIL_FROM');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('EMAIL_PROVIDER selects Brevo and Resend', async () => {
    const envKeys = ['EMAIL_PROVIDER', 'EMAIL_PROVIDER_API_KEY', 'EMAIL_FROM', 'EMAIL_REQUEST_TIMEOUT_MS'];
    const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    const originalFetch = globalThis.fetch;
    const apiKey = ['provider', 'selection', 'fixture'].join('-');
    const fetchImpl = jest.fn().mockResolvedValue({ status: 200 });
    try {
      process.env.EMAIL_PROVIDER_API_KEY = apiKey;
      process.env.EMAIL_FROM = 'no-reply@poshaak.test';
      process.env.EMAIL_REQUEST_TIMEOUT_MS = '8000';
      globalThis.fetch = fetchImpl;
      process.env.EMAIL_PROVIDER = 'brevo';
      await createEmailSender({ adapter: 'provider' }).send({
        to: 'buyer@example.test', subject: 'Brevo selection', text: 'Body',
      });
      expect(fetchImpl.mock.calls[0][0]).toBe('https://api.brevo.com/v3/smtp/email');

      fetchImpl.mockClear();
      process.env.EMAIL_PROVIDER = 'resend';
      await createEmailSender({ adapter: 'provider' }).send({
        to: 'buyer@example.test', subject: 'Resend selection', text: 'Body',
      });
      expect(fetchImpl.mock.calls[0][0]).toBe('https://api.resend.com/emails');
    } finally {
      globalThis.fetch = originalFetch;
      for (const [key, value] of Object.entries(originalEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
