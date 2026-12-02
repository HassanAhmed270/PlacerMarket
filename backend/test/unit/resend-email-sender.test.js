const { createResendEmailSender } = require('../../src/lib/adapters/resendEmailSender');

describe('FR-79h: Resend live email sender', () => {
  test('sends successfully and includes an idempotency key', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ status: 200 });
    const sender = createResendEmailSender({
      apiKey: 'test-resend-key',
      from: 'Poshaak <no-reply@poshaak.test>',
      fetchImpl,
    });
    await expect(sender.send({
      to: 'buyer@example.test',
      subject: 'Test',
      text: 'Test body',
      queueMessageId: 'job-123',
    })).resolves.toEqual({ accepted: true });
    const [, options] = fetchImpl.mock.calls[0];
    expect(options.headers['Idempotency-Key']).toMatch(/^[a-f0-9]{64}$/);
  });

  test('classifies 429 as retryable', async () => {
    const sender = createResendEmailSender({
      apiKey: 'test-resend-key',
      from: 'no-reply@poshaak.test',
      fetchImpl: jest.fn().mockResolvedValue({ status: 429 }),
    });
    await expect(sender.send({ to: 'buyer@example.test', subject: 'Test', text: 'Body', queueMessageId: '429' }))
      .rejects.toMatchObject({ retryable: true, statusCode: 429 });
  });

  test('classifies 422 as non-retryable', async () => {
    const sender = createResendEmailSender({
      apiKey: 'test-resend-key',
      from: 'no-reply@poshaak.test',
      fetchImpl: jest.fn().mockResolvedValue({ status: 422 }),
    });
    await expect(sender.send({ to: 'buyer@example.test', subject: 'Test', text: 'Body', queueMessageId: '422' }))
      .rejects.toMatchObject({ retryable: false, statusCode: 422 });
  });

  test('times out as retryable', async () => {
    const sender = createResendEmailSender({
      apiKey: 'test-resend-key',
      from: 'no-reply@poshaak.test',
      timeoutMs: 5,
      fetchImpl: () => new Promise((_resolve, reject) => {
        setTimeout(() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), 20);
      }),
    });
    await expect(sender.send({ to: 'buyer@example.test', subject: 'Test', text: 'Body' }))
      .rejects.toMatchObject({ retryable: true });
  });

  test('requires valid sender and never exposes key', async () => {
    expect(() => createResendEmailSender({ apiKey: 'test-key', from: 'bad from' })).toThrow('EMAIL_FROM');
    const sender = createResendEmailSender({
      apiKey: 'super-secret-test-key',
      from: 'no-reply@poshaak.test',
      fetchImpl: jest.fn().mockRejectedValue(new Error('super-secret-test-key')),
    });
    await expect(sender.send({ to: 'buyer@example.test', subject: 'Test', text: 'Body' }))
      .rejects.not.toThrow('super-secret-test-key');
  });
});
