const crypto = require('node:crypto');

class ResendEmailError extends Error {
  constructor(message, { retryable, statusCode } = {}) {
    super(message);
    this.name = 'ResendEmailError';
    this.retryable = Boolean(retryable);
    this.statusCode = statusCode;
  }
}

function createResendEmailSender({
  apiKey = process.env.EMAIL_PROVIDER_API_KEY,
  from = process.env.EMAIL_FROM,
  timeoutMs = Number(process.env.EMAIL_REQUEST_TIMEOUT_MS || 8000),
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim() || /^(CHANGE_ME|example)/i.test(apiKey)) {
    throw new Error('Configuration error: EMAIL_PROVIDER_API_KEY is missing');
  }
  if (typeof from !== 'string' || !/^([^<>@\s]+@[^<>@\s]+|.{1,128}<[^<>@\s]+@[^<>@\s]+>)$/.test(from.trim())) {
    throw new Error('Configuration error: EMAIL_FROM is missing or malformed');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Configuration error: EMAIL_REQUEST_TIMEOUT_MS must be a positive integer');
  }
  if (typeof fetchImpl !== 'function') throw new Error('Resend email sender requires fetch');

  return Object.freeze({
    kind: 'live',
    async send({ to, subject, text, queueMessageId, idempotencyKey } = {}) {
      if (typeof to !== 'string' || typeof subject !== 'string' || typeof text !== 'string') {
        throw new TypeError('Email messages require to, subject, and text fields.');
      }
      const sourceKey = String(queueMessageId || idempotencyKey || '');
      const key = sourceKey
        ? crypto.createHash('sha256').update(`resend-email:${sourceKey}`).digest('hex')
        : crypto.createHash('sha256').update(`resend-email:${to}:${subject}:${text}`).digest('hex');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': key,
          },
          body: JSON.stringify({ from: from.trim(), to: [to], subject, text }),
          signal: controller.signal,
        });
        if (response.status >= 200 && response.status < 300) return { accepted: true };
        throw new ResendEmailError(
          response.status === 429 || response.status >= 500
            ? 'Email provider is temporarily unavailable.'
            : 'Email provider rejected the request.',
          { retryable: response.status === 429 || response.status >= 500, statusCode: response.status },
        );
      } catch (error) {
        if (error instanceof ResendEmailError) throw error;
        if (error?.name === 'AbortError') {
          throw new ResendEmailError('Email provider request timed out.', { retryable: true });
        }
        throw new ResendEmailError('Email provider is temporarily unavailable.', { retryable: true });
      } finally {
        clearTimeout(timer);
      }
    },
  });
}

module.exports = { createResendEmailSender, ResendEmailError };
