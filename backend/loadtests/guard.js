export function resolveTarget(env = {}) {
  const raw = typeof env.STAGING_BASE_URL === 'string' ? env.STAGING_BASE_URL.trim() : '';
  if (!raw) throw new Error('STAGING_BASE_URL is required');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('STAGING_BASE_URL must be a full http(s) URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('STAGING_BASE_URL must use http or https');
  }
  const host = url.hostname.toLowerCase();
  const allowHost = typeof env.LOAD_TEST_ALLOW_HOST === 'string'
    ? env.LOAD_TEST_ALLOW_HOST.trim().toLowerCase()
    : '';
  const accepted = host === 'localhost' ||
    host === '127.0.0.1' ||
    /(?:staging|stg|test)/.test(host) ||
    (allowHost && host === allowHost);
  if (!accepted) throw new Error('STAGING_BASE_URL must point to localhost or a staging/test host');
  return raw.replace(/\/+$/, '');
}
