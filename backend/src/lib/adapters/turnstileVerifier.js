class TurnstileVerifierError extends Error {
  constructor() {
    super('Challenge verification is temporarily unavailable.');
    this.name = 'TurnstileVerifierError';
  }
}

function createTurnstileVerifier({
  secret = process.env.CHALLENGE_PROVIDER_KEY,
  timeoutMs = Number(process.env.CHALLENGE_REQUEST_TIMEOUT_MS || 8000),
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof secret !== 'string' || !secret.trim()) throw new Error('CHALLENGE_PROVIDER_KEY is required');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new Error('CHALLENGE_REQUEST_TIMEOUT_MS must be positive');
  if (typeof fetchImpl !== 'function') throw new Error('Turnstile verifier requires fetch');
  return Object.freeze({
    kind: 'live',
    async verify({ token, ip } = {}) {
      if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
        return { verified: false, source: 'turnstile' };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const body = new URLSearchParams({ secret, response: token });
        if (typeof ip === 'string' && ip) body.set('remoteip', ip);
        const response = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
          signal: controller.signal,
        });
        if (!response || response.status < 200 || response.status >= 300) return { verified: false, source: 'turnstile' };
        const payload = await response.json();
        return { verified: payload?.success === true, source: 'turnstile' };
      } catch {
        return { verified: false, source: 'turnstile' };
      } finally {
        clearTimeout(timer);
      }
    },
  });
}

module.exports = { createTurnstileVerifier, TurnstileVerifierError };
