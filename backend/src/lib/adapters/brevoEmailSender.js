class BrevoEmailError extends Error {
  constructor(message, { retryable, statusCode } = {}) {
    super(message);
    this.name = 'BrevoEmailError';
    this.retryable = Boolean(retryable);
    this.statusCode = statusCode;
  }
}

function parseSender(from) {
  if (typeof from !== 'string' || !/^([^<>@\s]+@[^<>@\s]+|.{1,128}<[^<>@\s]+@[^<>@\s]+>)$/.test(from.trim())) {
    throw new Error('Configuration error: EMAIL_FROM is missing or malformed');
  }
  const value = from.trim();
  const named = /^(.*?)\s*<([^<>@\s]+@[^<>@\s]+)>$/.exec(value);
  return named
    ? { email: named[2], ...(named[1].trim() ? { name: named[1].trim() } : {}) }
    : { email: value };
}

function createBrevoEmailSender({
  apiKey = process.env.EMAIL_PROVIDER_API_KEY,
  from = process.env.EMAIL_FROM,
  timeoutMs = Number(process.env.EMAIL_REQUEST_TIMEOUT_MS || 8000),
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim() || /^(CHANGE_ME|example)/i.test(apiKey)) {
    throw new Error('Configuration error: EMAIL_PROVIDER_API_KEY is missing');
  }
  const sender = parseSender(from);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Configuration error: EMAIL_REQUEST_TIMEOUT_MS must be a positive integer');
  }
  if (typeof fetchImpl !== 'function') throw new Error('Brevo email sender requires fetch');

  return Object.freeze({
    kind: 'live',
    async send({ to, subject, text } = {}) {
      if (typeof to !== 'string' || typeof subject !== 'string' || typeof text !== 'string') {
        throw new TypeError('Email messages require to, subject, and text fields.');
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'api-key': apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            sender,
            to: [{ email: to }],
            subject,
            textContent: text,
          }),
          signal: controller.signal,
        });
        if (response.status >= 200 && response.status < 300) return { accepted: true };
        const retryable = response.status === 429 || response.status >= 500;
        throw new BrevoEmailError(
          retryable ? 'Email provider is temporarily unavailable.' : 'Email provider rejected the request.',
          { retryable, statusCode: response.status },
        );
      } catch (error) {
        if (error instanceof BrevoEmailError) throw error;
        if (error?.name === 'AbortError') {
          throw new BrevoEmailError('Email provider request timed out.', { retryable: true });
        }
        throw new BrevoEmailError('Email provider is temporarily unavailable.', { retryable: true });
      } finally {
        clearTimeout(timer);
      }
    },
  });
}

module.exports = { createBrevoEmailSender, BrevoEmailError };
