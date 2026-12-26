const { getJwtConfig } = require('./lib/jwt');
const { parseAllowedOrigins } = require('./middleware/cors');
const { keyProviderFromEnv } = require('./lib/keyProvider');

const DEFAULTS = Object.freeze({
  EMAIL_CODE_LENGTH: 6,
  EMAIL_CODE_TTL_SECONDS: 300,
  EMAIL_CODE_MAX_ATTEMPTS: 3,
  EMAIL_CODE_RESEND_SECONDS: 60,
  EMAIL_CODE_ADDRESS_HOURLY_MAX: 5,
  EMAIL_CODE_ADDRESS_DAILY_MAX: 10,
  EMAIL_CODE_IP_SOFT_HOURLY_SIGNAL: 30,
  EMAIL_CODE_IP_SIGNAL_WINDOW_SECONDS: 3600,
  EMAIL_CODE_FAILURES_HOURLY_LOCK: 10,
  EMAIL_CODE_FAILURE_WINDOW_SECONDS: 3600,
  EMAIL_CODE_LOCK_SECONDS: 900,
  EMAIL_CODE_HOURLY_WINDOW_SECONDS: 3600,
  EMAIL_CODE_DAILY_WINDOW_SECONDS: 86400,
  PASSWORD_HASH_MAX_CONCURRENCY: 4,
  ARGON2_MEMORY_KIB: 65536,
  ARGON2_TIME_COST: 3,
  ARGON2_PARALLELISM: 1,
  AUTH_BUYER_REFRESH_ABSOLUTE_SECONDS: 2592000,
  AUTH_BUYER_REFRESH_IDLE_SECONDS: 604800,
  AUTH_STAFF_REFRESH_ABSOLUTE_SECONDS: 28800,
  AUTH_STAFF_REFRESH_IDLE_SECONDS: 1800,
  PASSWORD_RESET_TTL_SECONDS: 1800,
  RATE_LIMIT_WINDOW_SECONDS: 3600,
  RATE_LIMIT_LOGIN_IP_MAX: 30,
  RATE_LIMIT_LOGIN_ACCOUNT_MAX: 10,
  RATE_LIMIT_SIGNUP_IP_MAX: 5,
  RATE_LIMIT_SIGNUP_ACCOUNT_MAX: 3,
  RATE_LIMIT_RESET_IP_MAX: 10,
  RATE_LIMIT_RESET_ACCOUNT_MAX: 5,
  RATE_LIMIT_OFFER_IP_MAX: 60,
  RATE_LIMIT_OFFER_ACCOUNT_MAX: 30,
  RATE_LIMIT_SEARCH_IP_MAX: 60,
  RATE_LIMIT_SEARCH_ACCOUNT_MAX: 30,
  RATE_LIMIT_CONVERSATION_HOURLY_MAX: 10,
  RATE_LIMIT_CONVERSATION_DAILY_MAX: 30,
  RATE_LIMIT_CONVERSATION_HOURLY_WINDOW_SECONDS: 3600,
  RATE_LIMIT_CONVERSATION_DAILY_WINDOW_SECONDS: 86400,
  RATE_LIMIT_MESSAGE_MINUTE_MAX: 10,
  RATE_LIMIT_MESSAGE_HOURLY_MAX: 60,
  RATE_LIMIT_MESSAGE_MINUTE_WINDOW_SECONDS: 60,
  RATE_LIMIT_MESSAGE_HOURLY_WINDOW_SECONDS: 3600,
  RATE_LIMIT_SECURITY_IP_MAX: 10,
  RATE_LIMIT_SECURITY_ACCOUNT_MAX: 5,
  RATE_LIMIT_ADMIN_OPS_IP_MAX: 300,
  RATE_LIMIT_ADMIN_OPS_ACCOUNT_MAX: 120,
  RATE_LIMIT_PAYMENTS_IP_MAX: 60,
  RATE_LIMIT_PAYMENTS_ACCOUNT_MAX: 20,
  STEP_UP_GRANT_TTL_SECONDS: 300,
  REFUND_MAX_AUTO_ATTEMPTS: 6,
  PAYOUT_CHANGED_RECENT_DAYS: 7,
});

const PLACEHOLDER = /(?:CHANGE_ME|CHANGE-ME|YOUR[_ -]?|EXAMPLE|PASSWORD|REPLACE[_ -]?ME)/i;

function positiveInteger(env, key, fallback = DEFAULTS[key]) {
  const raw = env[key];
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Configuration error: ${key} must be a positive integer.`);
  }
  return value;
}

function parseTrustProxyHops(env = process.env) {
  const raw = env.TRUST_PROXY_HOPS;
  if (raw === undefined || raw === '') return 1;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0 || value > 10) {
    if (env.NODE_ENV === 'production') {
      throw new Error('Configuration error: TRUST_PROXY_HOPS must be an integer from 0 to 10.');
    }
    return 1;
  }
  return value;
}

function assertCredential(env, key, { minimumBytes = 1 } = {}) {
  const value = env[key];
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') < minimumBytes || PLACEHOLDER.test(value)) {
    throw new Error(`Configuration error: ${key} is missing, too short, or still a placeholder.`);
  }
}

function assertUrl(env, key, protocols) {
  assertCredential(env, key);
  let parsed;
  try { parsed = new URL(env[key]); }
  catch { throw new Error(`Configuration error: ${key} must be a valid URL.`); }
  if (!protocols.includes(parsed.protocol) || !parsed.hostname) {
    throw new Error(`Configuration error: ${key} must use ${protocols.join(' or ')} and include a host.`);
  }
  return parsed;
}

function validatePaymentsAdminCount(env, enrolledAdminCount) {
  if (env.NODE_ENV !== 'production' || env.PAYMENTS_ENABLED !== '1') return;
  if (!Number.isSafeInteger(enrolledAdminCount) || enrolledAdminCount < 2) {
    throw new Error('Configuration error: PAYMENTS_ENABLED=1 requires at least two distinct, enrolled, non-suspended Admins.');
  }
}

function getSecurityLimits(env = process.env) {
  const limits = {};
  for (const key of Object.keys(DEFAULTS)) limits[key] = positiveInteger(env, key);
  if (limits.EMAIL_CODE_LENGTH > 12) {
    throw new Error('Configuration error: EMAIL_CODE_LENGTH must not exceed 12.');
  }
  if (limits.STEP_UP_GRANT_TTL_SECONDS > 900) {
    throw new Error('Configuration error: STEP_UP_GRANT_TTL_SECONDS must not exceed 900.');
  }
  return Object.freeze(limits);
}

function getRuntimeConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  if (env.PAYMENT_GATEWAY_PROVIDER === 'stripe') {
    if (typeof env.STRIPE_SECRET_KEY !== 'string' ||
        !env.STRIPE_SECRET_KEY.startsWith('sk_test_') ||
        env.STRIPE_SECRET_KEY.startsWith('sk_live_')) {
      throw new Error('Configuration error: STRIPE_SECRET_KEY must be a Stripe test-mode key.');
    }
    if (typeof env.STRIPE_WEBHOOK_SECRET !== 'string' ||
        !env.STRIPE_WEBHOOK_SECRET.startsWith('whsec_')) {
      throw new Error('Configuration error: STRIPE_WEBHOOK_SECRET must start with whsec_.');
    }
  }
  const emailProvider = env.EMAIL_PROVIDER || 'resend';
  if (!['resend', 'brevo'].includes(emailProvider)) {
    throw new Error('Configuration error: EMAIL_PROVIDER must be resend or brevo.');
  }
  const workerMode = env.WORKER_MODE || 'separate';
  if (!['separate', 'embedded'].includes(workerMode)) {
    throw new Error('Configuration error: WORKER_MODE must be separate or embedded');
  }
  const trustProxyHops = parseTrustProxyHops(env);
  if (env.LOG_LEVEL && !['debug', 'info', 'warn', 'error'].includes(String(env.LOG_LEVEL).toLowerCase())) {
    if (production) throw new Error('Configuration error: LOG_LEVEL must be debug, info, warn, or error.');
  }
  const jwt = getJwtConfig(env);
  const origins = parseAllowedOrigins(env.CORS_ORIGINS || '');
  if (production && origins.size === 0) {
    throw new Error('Configuration error: CORS_ORIGINS must contain at least one allowed origin in production.');
  }

  let database = null;
  let redis = null;
  let payoutKeyProvider = null;
  if (production) {
    database = assertUrl(env, 'DATABASE_URL', ['postgres:', 'postgresql:']);
    if (env.DATABASE_SSL !== 'verify-full') {
      throw new Error('Configuration error: DATABASE_SSL must be verify-full in production.');
    }
    if (database.pathname.toLowerCase().includes('testing_only')) {
      throw new Error('Configuration error: DATABASE_URL cannot target testing_only in production.');
    }
    assertCredential(env, 'JWT_ACCESS_SECRET', { minimumBytes: 32 });
    redis = assertUrl(env, 'REDIS_URL', ['redis:', 'rediss:']);
    assertCredential(env, 'EMAIL_PROVIDER_API_KEY');
    if (typeof env.EMAIL_FROM !== 'string' || !/^([^<>@\s]+@[^<>@\s]+|.{1,128}<[^<>@\s]+@[^<>@\s]+>)$/.test(env.EMAIL_FROM.trim())) {
      throw new Error('Configuration error: EMAIL_FROM is missing or malformed');
    }
    assertCredential(env, 'EMAIL_QUEUE_ENCRYPTION_SECRET', { minimumBytes: 32 });
    assertCredential(env, 'STAFF_TOTP_ENCRYPTION_SECRET', { minimumBytes: 32 });
    payoutKeyProvider = keyProviderFromEnv(env);
    assertCredential(env, 'MEDIA_SIGNING_SECRET', { minimumBytes: 32 });
    assertCredential(env, 'CHALLENGE_PROVIDER_KEY');
    if (env.MEDIA_STORAGE_ADAPTER === 's3') {
      for (const name of ['S3_ENDPOINT', 'S3_REGION', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
        if (name !== 'S3_REGION' && (typeof env[name] !== 'string' || !env[name].trim())) {
          throw new Error(`Configuration error: ${name} is required`);
        }
      }
    }
    if (env.EMAIL_SENDER_ADAPTER === 'fake' || env.CHALLENGE_VERIFIER_ADAPTER === 'fake' || env.ALLOW_FAKE_ADAPTERS === 'true' || env.DEV_FAKES === '1') {
      throw new Error('Configuration error: fake credential adapters are forbidden in production.');
    }
    if (env.EMAIL_SENDER_ADAPTER !== 'provider' || env.CHALLENGE_VERIFIER_ADAPTER !== 'provider') {
      throw new Error('Configuration error: production requires configured email and challenge provider adapters.');
    }
    if (env.PAYMENT_GATEWAY_PROVIDER !== undefined &&
        !['fake', 'stripe'].includes(env.PAYMENT_GATEWAY_PROVIDER)) {
      throw new Error('Configuration error: PAYMENT_GATEWAY_PROVIDER is unsupported.');
    }
  } else {
    const selectedFake = env.EMAIL_SENDER_ADAPTER === 'fake' || env.CHALLENGE_VERIFIER_ADAPTER === 'fake';
    if (selectedFake && env.ALLOW_FAKE_ADAPTERS !== 'true' && env.DEV_FAKES !== '1') {
      throw new Error('Configuration error: fake adapters require ALLOW_FAKE_ADAPTERS=true or DEV_FAKES=1 outside production.');
    }
  }

  const limits = getSecurityLimits(env);
  const jwtConfig = { ...jwt };
  return Object.freeze({
    production,
    workerMode,
    trustProxyHops,
    port: positiveInteger(env, 'PORT', 3000),
    jwt: jwtConfig,
    corsOrigins: origins,
    databaseUrl: production ? database.href : env.DATABASE_URL,
    redisUrl: production ? redis.href : env.REDIS_URL,
    limits: Object.freeze(limits),
    emailAdapter: env.EMAIL_SENDER_ADAPTER || null,
    emailProvider,
    challengeAdapter: env.CHALLENGE_VERIFIER_ADAPTER || null,
    allowFakeAdapters: !production && (env.ALLOW_FAKE_ADAPTERS === 'true' || env.DEV_FAKES === '1'),
    payoutKeyProvider,
  });
}

module.exports = {
  DEFAULTS,
  getSecurityLimits,
  getRuntimeConfig,
  parseTrustProxyHops,
  validatePaymentsAdminCount,
};
