const { createHmac } = require('node:crypto');
const {
  createStripePaymentGateway,
  decimalToMinorUnits,
} = require('../../src/lib/adapters/stripePaymentGateway');
const {
  PaymentGatewayConfigurationError,
  PaymentWebhookVerificationError,
  PaymentGatewayUnavailableError,
} = require('../../src/lib/adapters/paymentGateway');

const TEST_SECRET = 'sk_test_' + 'unit-only-not-a-real-key';
const WEBHOOK_SECRET = 'whsec_' + 'unit-only-not-a-real-secret';

describe('FR-61: Stripe test-mode payment adapter', () => {
  test('FR-61: converts decimal amounts to exact integer minor units', () => {
    expect(decimalToMinorUnits('0.50')).toBe('50');
    expect(decimalToMinorUnits('1300.00')).toBe('130000');
    expect(decimalToMinorUnits('99999999.99')).toBe('9999999999');
  });

  test('FR-61: sends hosted-checkout form fields and idempotency key', async () => {
    const calls = [];
    const fetchImpl = jest.fn(async (url, options) => {
      calls.push({ url, options });
      return { status: 200, json: async () => ({ id: 'cs_test_1', url: 'https://checkout.test/session' }) };
    });
    const gateway = createStripePaymentGateway({
      secretKey: TEST_SECRET,
      webhookSecret: WEBHOOK_SECRET,
      apiBase: 'https://api.test',
      fetchImpl,
    });

    await expect(gateway.createHostedCheckout({
      orderRef: 'order-1',
      amount: '1300.00',
      currency: 'PKR',
      idempotencyKey: 'pay-order-1',
      returnUrl: 'https://poshaak.test/payment-return',
    })).resolves.toEqual({
      providerPaymentRef: 'cs_test_1',
      checkoutUrl: 'https://checkout.test/session',
    });

    const body = new URLSearchParams(calls[0].options.body);
    expect(body.get('mode')).toBe('payment');
    expect(body.get('line_items[0][price_data][unit_amount]')).toBe('130000');
    expect(body.get('line_items[0][price_data][currency]')).toBe('pkr');
    expect(body.get('metadata[orderRef]')).toBe('order-1');
    expect(calls[0].options.headers.get('Idempotency-Key')).toBe('pay-order-1');
  });

  test('FR-61: verifies a runtime-built signed webhook, including multiple v1 values', async () => {
    const gateway = createStripePaymentGateway({
      secretKey: TEST_SECRET,
      webhookSecret: WEBHOOK_SECRET,
      fetchImpl: jest.fn(),
    });
    const now = new Date('2026-11-01T12:00:00.000Z');
    const timestamp = Math.floor(now.getTime() / 1000);
    const rawBody = Buffer.from(JSON.stringify({
      id: 'evt_test_1',
      type: 'checkout.session.completed',
      created: timestamp,
      data: { object: {
        id: 'cs_test_1',
        payment_status: 'paid',
        amount_total: 130000,
        currency: 'pkr',
      } },
    }));
    const signature = createHmac('sha256', WEBHOOK_SECRET)
      .update(`${timestamp}.`).update(rawBody).digest('hex');

    await expect(gateway.verifyWebhook({
      rawBody,
      headers: { 'stripe-signature': `t=${timestamp},v1=${'0'.repeat(64)},v1=${signature}` },
      now,
    })).resolves.toMatchObject({
      provider: 'stripe',
      eventId: 'evt_test_1',
      type: 'payment.succeeded',
      providerPaymentRef: 'cs_test_1',
      amount: '1300.00',
      currency: 'PKR',
    });
  });

  test('FR-61: rejects tampered bodies, wrong secrets, and expired timestamps', async () => {
    const gateway = createStripePaymentGateway({
      secretKey: TEST_SECRET,
      webhookSecret: WEBHOOK_SECRET,
      fetchImpl: jest.fn(),
    });
    const now = new Date('2026-11-01T12:00:00.000Z');
    const timestamp = Math.floor(now.getTime() / 1000);
    const rawBody = Buffer.from(JSON.stringify({ id: 'evt_test_2', type: 'customer.created' }));
    const signature = createHmac('sha256', WEBHOOK_SECRET)
      .update(`${timestamp}.`).update(rawBody).digest('hex');

    await expect(gateway.verifyWebhook({
      rawBody: Buffer.from(`${rawBody.toString()} `),
      headers: { 'stripe-signature': `t=${timestamp},v1=${signature}` },
      now,
    })).rejects.toBeInstanceOf(PaymentWebhookVerificationError);

    const wrong = createStripePaymentGateway({
      secretKey: TEST_SECRET,
      webhookSecret: 'whsec_' + 'different-unit-secret',
      fetchImpl: jest.fn(),
    });
    await expect(wrong.verifyWebhook({
      rawBody,
      headers: { 'stripe-signature': `t=${timestamp},v1=${signature}` },
      now,
    })).rejects.toBeInstanceOf(PaymentWebhookVerificationError);

    await expect(gateway.verifyWebhook({
      rawBody,
      headers: { 'stripe-signature': `t=${timestamp - 301},v1=${signature}` },
      now,
    })).rejects.toMatchObject({ code: 'stale_timestamp' });
  });

  test('FR-61: ignores harmless unsupported signed Stripe event types', async () => {
    const gateway = createStripePaymentGateway({
      secretKey: TEST_SECRET,
      webhookSecret: WEBHOOK_SECRET,
      fetchImpl: jest.fn(),
    });
    const now = new Date('2026-11-01T12:00:00.000Z');
    const timestamp = Math.floor(now.getTime() / 1000);
    const rawBody = Buffer.from(JSON.stringify({ id: 'evt_test_3', type: 'customer.created' }));
    const signature = createHmac('sha256', WEBHOOK_SECRET)
      .update(`${timestamp}.`).update(rawBody).digest('hex');
    await expect(gateway.verifyWebhook({
      rawBody,
      headers: { 'stripe-signature': `t=${timestamp},v1=${signature}` },
      now,
    })).resolves.toBeNull();
  });

  test('FR-61: fetches payment state and creates an idempotent refund', async () => {
    const calls = [];
    const fetchImpl = jest.fn(async (url, options) => {
      calls.push({ url, options });
      if (url.includes('/v1/checkout/sessions/')) {
        return { status: 200, json: async () => ({
          id: 'cs_test_1',
          payment_status: 'paid',
          status: 'complete',
          amount_total: 130000,
          currency: 'pkr',
          payment_intent: 'pi_test_1',
        }) };
      }
      return { status: 200, json: async () => ({ id: 're_test_1', status: 'succeeded' }) };
    });
    const gateway = createStripePaymentGateway({
      secretKey: TEST_SECRET,
      webhookSecret: WEBHOOK_SECRET,
      apiBase: 'https://api.test',
      fetchImpl,
    });

    await expect(gateway.fetchPayment({ providerPaymentRef: 'cs_test_1' })).resolves.toMatchObject({
      status: 'succeeded',
      amount: '1300.00',
      currency: 'PKR',
    });
    await expect(gateway.createRefund({
      providerPaymentRef: 'cs_test_1',
      amount: '130.00',
      idempotencyKey: 'refund-order-1',
    })).resolves.toEqual({
      providerRefundRef: 're_test_1',
      providerPaymentRef: 'cs_test_1',
      amount: '130.00',
      status: 'succeeded',
    });
    expect(calls[2].options.headers.get('Idempotency-Key')).toBe('refund-order-1');
  });

  test('FR-61: refuses live keys and unavailable refunds', async () => {
    expect(() => createStripePaymentGateway({
      secretKey: 'sk_live_' + 'forbidden',
      webhookSecret: WEBHOOK_SECRET,
      fetchImpl: jest.fn(),
    })).toThrow(PaymentGatewayConfigurationError);

    const fetchImpl = jest.fn(async () => ({
      status: 200,
      json: async () => ({ payment_intent: 'pi_test_1' }),
    }));
    const gateway = createStripePaymentGateway({
      secretKey: TEST_SECRET,
      webhookSecret: WEBHOOK_SECRET,
      apiBase: 'https://api.test',
      fetchImpl,
    });
    await expect(gateway.createRefund({
      providerPaymentRef: 'cs_test_1',
      amount: '10.00',
      idempotencyKey: 'refund-test',
    })).rejects.toBeInstanceOf(PaymentGatewayUnavailableError);
  });
});
