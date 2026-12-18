const { createHmac, timingSafeEqual } = require('node:crypto');
const {
  PaymentGatewayConfigurationError,
  PaymentGatewayUnavailableError,
  PaymentWebhookVerificationError,
} = require('./paymentGateway');

function nowMilliseconds(now) {
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number') return now;
  if (typeof now === 'string') return Date.parse(now);
  return Date.now();
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return undefined;
  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name);
  const value = key ? headers[key] : undefined;
  return Array.isArray(value) ? value[0] : value;
}

function decimalToMinorUnits(amount) {
  if (typeof amount !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(amount)) {
    throw new PaymentGatewayConfigurationError();
  }
  const [whole, fraction = ''] = amount.split('.');
  const minor = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  if (minor > 999999999999n) throw new PaymentGatewayConfigurationError();
  return String(minor);
}

function minorUnitsToDecimal(amountMinor) {
  if (!Number.isSafeInteger(amountMinor)) throw new PaymentGatewayUnavailableError();
  const negative = amountMinor < 0;
  const absolute = BigInt(Math.abs(amountMinor));
  return `${negative ? '-' : ''}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, '0')}`;
}

function normalizeStripeEvent(bodyBytes, { fallbackTimestampSeconds } = {}) {
  if (!Buffer.isBuffer(bodyBytes) && !(bodyBytes instanceof Uint8Array)) {
    throw new PaymentWebhookVerificationError('invalid_event');
  }
  let event;
  try {
    event = JSON.parse(Buffer.from(bodyBytes).toString('utf8'));
  } catch {
    throw new PaymentWebhookVerificationError('invalid_event');
  }
  if (!event || typeof event !== 'object' || Array.isArray(event) ||
      typeof event.id !== 'string' || !event.id ||
      typeof event.type !== 'string' || !event.type) {
    throw new PaymentWebhookVerificationError('invalid_event');
  }
  const supportedTypes = new Set([
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.expired',
    'checkout.session.async_payment_failed',
  ]);
  if (!supportedTypes.has(event.type)) return null;

  const session = event.data && event.data.object;
  if (!session || typeof session.id !== 'string' || !session.id) {
    throw new PaymentWebhookVerificationError('invalid_event');
  }
  let type;
  if (event.type === 'checkout.session.completed' && session.payment_status === 'paid') {
    type = 'payment.succeeded';
  } else if (event.type === 'checkout.session.async_payment_succeeded') {
    type = 'payment.succeeded';
  } else if (event.type === 'checkout.session.expired') {
    type = 'payment.failed';
  } else if (event.type === 'checkout.session.async_payment_failed') {
    type = 'payment.failed';
  } else {
    return null;
  }
  if (typeof session.currency !== 'string' || !session.currency ||
      !Number.isSafeInteger(session.amount_total) || session.amount_total < 0) {
    throw new PaymentWebhookVerificationError('invalid_event');
  }
  const occurredSeconds = Number.isSafeInteger(event.created)
    ? event.created
    : fallbackTimestampSeconds;
  if (!Number.isSafeInteger(occurredSeconds)) {
    throw new PaymentWebhookVerificationError('invalid_event');
  }
  return {
    provider: 'stripe',
    eventId: event.id,
    type,
    providerPaymentRef: session.id,
    amount: minorUnitsToDecimal(session.amount_total),
    currency: session.currency.toUpperCase(),
    occurredAt: new Date(occurredSeconds * 1000).toISOString(),
  };
}

async function stripeRequest(fetchImpl, baseUrl, method, path, { authorization, body, idempotencyKey } = {}) {
  let response;
  try {
    const headers = new Headers();
    headers.set('Authorization', `Bearer ${authorization}`);
    if (body) headers.set('Content-Type', 'application/x-www-form-urlencoded');
    if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey);
    response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers,
      ...(body ? { body } : {}),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new PaymentGatewayUnavailableError();
  }

  if (response.status >= 500) throw new PaymentGatewayUnavailableError();
  if (response.status >= 400) {
    throw new PaymentGatewayUnavailableError(new Error(`Stripe API returned ${response.status}.`));
  }

  try {
    return await response.json();
  } catch {
    throw new PaymentGatewayUnavailableError();
  }
}

function createStripePaymentGateway({
  secretKey = process.env.STRIPE_SECRET_KEY,
  webhookSecret = process.env.STRIPE_WEBHOOK_SECRET,
  apiBase = process.env.STRIPE_API_BASE || 'https://api.stripe.com',
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof secretKey !== 'string' || !secretKey.startsWith('sk_test_') ||
      secretKey.startsWith('sk_live_')) {
    throw new PaymentGatewayConfigurationError();
  }
  if (typeof webhookSecret !== 'string' || !webhookSecret.startsWith('whsec_')) {
    throw new PaymentGatewayConfigurationError();
  }
  if (typeof fetchImpl !== 'function') throw new PaymentGatewayConfigurationError();
  let baseUrl;
  try {
    const parsed = new URL(apiBase);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
    baseUrl = parsed.href.replace(/\/$/, '');
  } catch {
    throw new PaymentGatewayConfigurationError();
  }

  return {
    provider: 'stripe',

    async createHostedCheckout({ orderRef, amount, currency, idempotencyKey, returnUrl }) {
      const unitAmount = decimalToMinorUnits(amount);
      const params = new URLSearchParams();
      params.set('mode', 'payment');
      params.set('line_items[0][price_data][currency]', String(currency).toLowerCase());
      params.set('line_items[0][price_data][unit_amount]', unitAmount);
      params.set('line_items[0][price_data][product_data][name]', 'Poshaak order');
      params.set('line_items[0][quantity]', '1');
      params.set('client_reference_id', orderRef);
      params.set('metadata[orderRef]', orderRef);
      params.set('success_url', returnUrl);
      params.set('cancel_url', returnUrl);
      const session = await stripeRequest(fetchImpl, baseUrl, 'POST', '/v1/checkout/sessions', {
        authorization: secretKey,
        body: params,
        idempotencyKey,
      });
      if (typeof session.id !== 'string' || typeof session.url !== 'string') {
        throw new PaymentGatewayUnavailableError();
      }
      return { providerPaymentRef: session.id, checkoutUrl: session.url };
    },

    async verifyWebhook({ rawBody, headers, now }) {
      if (!Buffer.isBuffer(rawBody) && !(rawBody instanceof Uint8Array)) {
        throw new PaymentWebhookVerificationError('invalid_body');
      }
      const header = headerValue(headers, 'stripe-signature');
      if (typeof header !== 'string' || !header) {
        throw new PaymentWebhookVerificationError('invalid_signature');
      }
      let timestamp;
      const signatures = [];
      for (const part of header.split(',')) {
        const separator = part.indexOf('=');
        if (separator < 1) continue;
        const key = part.slice(0, separator).trim();
        const value = part.slice(separator + 1).trim();
        if (key === 't' && /^\d+$/.test(value)) timestamp = Number(value);
        if (key === 'v1' && /^[a-f0-9]{64}$/i.test(value)) signatures.push(value);
      }
      const currentSeconds = Math.floor(nowMilliseconds(now) / 1000);
      if (!Number.isSafeInteger(timestamp) || signatures.length === 0) {
        throw new PaymentWebhookVerificationError('invalid_signature');
      }
      if (Math.abs(currentSeconds - timestamp) > 300) {
        throw new PaymentWebhookVerificationError('stale_timestamp');
      }

      const bodyBytes = Buffer.from(rawBody);
      const expected = Buffer.from(
        createHmac('sha256', webhookSecret).update(`${timestamp}.`).update(bodyBytes).digest('hex'),
        'hex',
      );
      let verified = false;
      for (const signature of signatures) {
        const received = Buffer.from(signature, 'hex');
        if (received.length === expected.length && timingSafeEqual(expected, received)) verified = true;
      }
      if (!verified) throw new PaymentWebhookVerificationError('invalid_signature');

      return normalizeStripeEvent(bodyBytes, { fallbackTimestampSeconds: timestamp });
    },

    async fetchPayment({ providerPaymentRef }) {
      if (typeof providerPaymentRef !== 'string' || !providerPaymentRef) {
        throw new PaymentGatewayUnavailableError();
      }
      const session = await stripeRequest(fetchImpl, baseUrl, 'GET',
        `/v1/checkout/sessions/${encodeURIComponent(providerPaymentRef)}`, { authorization: secretKey });
      let status = 'pending';
      if (session.payment_status === 'paid') status = 'succeeded';
      else if (session.status === 'expired') status = 'failed';
      if (!Number.isSafeInteger(session.amount_total) || typeof session.currency !== 'string') {
        throw new PaymentGatewayUnavailableError();
      }
      return {
        providerPaymentRef,
        status,
        amount: minorUnitsToDecimal(session.amount_total),
        currency: session.currency.toUpperCase(),
      };
    },

    async createRefund({ providerPaymentRef, amount, idempotencyKey }) {
      const session = await stripeRequest(fetchImpl, baseUrl, 'GET',
        `/v1/checkout/sessions/${encodeURIComponent(providerPaymentRef)}`, { authorization: secretKey });
      if (typeof session.payment_intent !== 'string') throw new PaymentGatewayUnavailableError();
      const params = new URLSearchParams();
      params.set('payment_intent', session.payment_intent);
      params.set('amount', decimalToMinorUnits(amount));
      const refund = await stripeRequest(fetchImpl, baseUrl, 'POST', '/v1/refunds', {
        authorization: secretKey,
        body: params,
        idempotencyKey,
      });
      if (refund.status !== 'succeeded') throw new PaymentGatewayUnavailableError();
      if (typeof refund.id !== 'string') throw new PaymentGatewayUnavailableError();
      return {
        providerRefundRef: refund.id,
        providerPaymentRef,
        amount: String(amount),
        status: 'succeeded',
      };
    },

    parseStoredEvent({ rawBody }) {
      let fallbackTimestampSeconds;
      if (Buffer.isBuffer(rawBody) || rawBody instanceof Uint8Array) {
        try {
          const stored = JSON.parse(Buffer.from(rawBody).toString('utf8'));
          if (Number.isSafeInteger(stored.created)) fallbackTimestampSeconds = stored.created;
        } catch {
          // normalizeStripeEvent will return the typed invalid-event error.
        }
      }
      return normalizeStripeEvent(rawBody, { fallbackTimestampSeconds });
    },
  };
}

module.exports = {
  createStripePaymentGateway,
  decimalToMinorUnits,
  normalizeStripeEvent,
};
