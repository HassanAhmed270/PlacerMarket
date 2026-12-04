const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { getRuntimeConfig } = require('../../src/config');
const { keyProviderFromEnv } = require('../../src/lib/keyProvider');
const { createEmailSender } = require('../../src/lib/adapters/emailSender');
const { createChallengeVerifier } = require('../../src/lib/adapters/challengeVerifier');
const { createCdnPurger } = require('../../src/lib/adapters/cdnPurger');
const { createStorageAdapter } = require('../../src/lib/storage');
const { createRedisClient } = require('../../src/lib/redis');
const { createQueueClient } = require('../../src/lib/queue');
const { shutdownTimeout } = require('../../src/lib/shutdown');

const renderPath = path.resolve(__dirname, '../../../render.yaml');

function fakeRenderValue(name) {
  const values = {
    DATABASE_URL: 'postgres://app:fake-db-secret@db.test:5432/marketplace',
    DATABASE_URL_WORKER: 'postgres://worker:fake-worker-secret@db.test:5432/marketplace',
    DATABASE_URL_MIGRATOR: 'postgres://migrator:fake-migrator-secret@db.test:5432/marketplace',
    QUEUE_DATABASE_URL: 'postgres://queue:fake-queue-secret@db.test:5432/marketplace',
    REDIS_URL: 'rediss://cache.test:6380',
    JWT_ACCESS_SECRET: 'j'.repeat(48),
    CORS_ORIGINS: 'https://project.vercel.app',
    EMAIL_PROVIDER_API_KEY: 'fake-email-provider-api-key-value',
    EMAIL_FROM: 'Poshaak <no-reply@example.test>',
    EMAIL_QUEUE_ENCRYPTION_SECRET: 'fake-email-queue-encryption-secret-material-32-bytes',
    STAFF_TOTP_ENCRYPTION_SECRET: 'fake-staff-totp-encryption-secret-material-32-bytes',
    PAYOUT_ENCRYPTION_KEYS_JSON: JSON.stringify({ 'test-key': Buffer.alloc(32, 7).toString('base64') }),
    PAYOUT_ENCRYPTION_ACTIVE_KEY_ID: 'test-key',
    MEDIA_SIGNING_SECRET: 'fake-private-media-signing-secret-material-32-bytes',
    CHALLENGE_PROVIDER_KEY: 'fake-challenge-provider-secret-value',
    S3_ENDPOINT: 'https://storage.test',
    S3_BUCKET: 'private-media-test',
    S3_ACCESS_KEY_ID: 'fake-storage-access-key',
    S3_SECRET_ACCESS_KEY: 'fake-storage-secret-key',
    PUBLIC_BASE_URL: 'https://project.vercel.app',
  };
  return values[name] || `fake-${name.toLowerCase()}-value`;
}

describe('FR-79h: documented Render production environment validates before network startup', () => {
  test('the active Render web variables satisfy real production configuration and adapter constructors', () => {
    const renderConfig = yaml.load(fs.readFileSync(renderPath, 'utf8'));
    const web = renderConfig.services.find(({ type, name }) => type === 'web' && name === 'poshaak-web');
    const envVars = web.envVars;
    const env = Object.fromEntries(envVars.map(({ key, value }) => [
      key,
      value === undefined ? fakeRenderValue(key) : String(value),
    ]));
    expect(Object.keys(env).sort()).toEqual(envVars.map(({ key }) => key).sort());

    const originalEnv = { ...process.env };
    try {
      for (const key of Object.keys(process.env)) delete process.env[key];
      Object.assign(process.env, env);

      const config = getRuntimeConfig(env);
      expect(config).toMatchObject({ production: true, workerMode: 'embedded', emailProvider: 'brevo' });
      expect(shutdownTimeout(process.env)).toBe(25000);
      expect(keyProviderFromEnv(env).activeKeyId).toBe('test-key');
      expect(createCdnPurger({
        adapter: env.CDN_PURGE_ADAPTER,
        adapterModule: env.CDN_PURGE_ADAPTER_MODULE,
        production: true,
      })).toMatchObject({ kind: 'live', provider: 'none' });
      expect(createEmailSender({ adapter: 'provider', production: true }).kind).toBe('live');
      expect(createChallengeVerifier({ adapter: 'provider', production: true })).toBeDefined();
      expect(createStorageAdapter({ env })).toBeDefined();
      expect(createRedisClient({
        url: env.REDIS_URL,
        clientFactory: () => ({ on() {}, isOpen: false }),
      })).toBeDefined();
      expect(createQueueClient({
        connectionString: env.QUEUE_DATABASE_URL,
        worker: true,
        PgBossClass: class FakePgBoss {
          constructor() {}
          on() {}
        },
      })).toBeDefined();
    } finally {
      for (const key of Object.keys(process.env)) delete process.env[key];
      Object.assign(process.env, originalEnv);
    }
  });
});
