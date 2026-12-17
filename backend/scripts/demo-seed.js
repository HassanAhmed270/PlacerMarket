const { randomBytes, randomInt } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { encryptStaffTotpSecret, generateTotpSecret } = require('../src/lib/totp');

const demoEnvPath = path.join(__dirname, '..', '.demo.env');
if (fs.existsSync(demoEnvPath) && typeof process.loadEnvFile === 'function') process.loadEnvFile(demoEnvPath);

function requireDevelopmentTarget(env = process.env) {
  if (env.NODE_ENV === 'production' || env.DEV_FAKES !== '1') {
    throw new Error('demo:seed requires non-production DEV_FAKES=1.');
  }
  if (!env.DEMO_DATABASE_URL) throw new Error('Set DEMO_DATABASE_URL to a local development database before demo:seed.');
  const url = new URL(env.DEMO_DATABASE_URL);
  const databaseName = decodeURIComponent(url.pathname.slice(1));
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1', '::1'].includes(url.hostname) ||
      !/(?:demo|dev|local)/i.test(databaseName) || /testing_only|test/i.test(databaseName)) {
    throw new Error('demo:seed only accepts a localhost database whose name includes demo, dev, or local (never testing_only).');
  }
  return env.DEMO_DATABASE_URL;
}

function secret(name, bytes = 32) {
  const existing = process.env[name];
  return typeof existing === 'string' && existing.length >= bytes && !/CHANGE_ME|EXAMPLE|REPLACE/i.test(existing)
    ? existing : randomBytes(bytes).toString('base64url');
}

function payoutKeyConfiguration() {
  try {
    const activeKeyId = process.env.PAYOUT_ENCRYPTION_ACTIVE_KEY_ID;
    const keys = JSON.parse(process.env.PAYOUT_ENCRYPTION_KEYS_JSON);
    if (typeof activeKeyId === 'string' && Buffer.from(keys[activeKeyId] || '', 'base64').length === 32) {
      return { activeKeyId, keysJson: JSON.stringify(keys) };
    }
  } catch { /* A new local demo key is generated below. */ }
  return { activeKeyId: 'demo-v1', keysJson: JSON.stringify({ 'demo-v1': randomBytes(32).toString('base64') }) };
}

function serializeDemoEnv(values) {
  return `${Object.entries(values).map(([key, value]) => {
    const serialized = String(value);
    // Node's --env-file preserves JSON backslashes inside quoted strings; single quotes
    // retain JSON's own double quotes without escaping the JSON text.
    return `${key}=${key === 'PAYOUT_ENCRYPTION_KEYS_JSON' ? `'${serialized}'` : serialized}`;
  }).join('\n')}\n`;
}

async function createDemoModerator({ db, env = process.env, name, email, phone, passwordHash, cityId, totpSecret }) {
  requireDevelopmentTarget(env);
  const encrypted = encryptStaffTotpSecret(totpSecret);
  const { rows } = await db.query(
    `INSERT INTO users (full_name, phone, email, password_hash, city_id, role)
     VALUES ($1, $2, $3, $4, $5, 'moderator') RETURNING id`,
    [name, phone, email, passwordHash, cityId]
  );
  if (!rows[0]) throw new Error('Demo moderator account was not created.');
  await db.query(
    `INSERT INTO staff_totp_credentials
       (user_id, encrypted_secret, nonce, auth_tag, key_version, enabled_at, last_used_step)
     VALUES ($1, $2, $3, $4, $5, now(), NULL)`,
    [rows[0].id, encrypted.encryptedSecret, encrypted.nonce, encrypted.authTag, encrypted.keyVersion]
  );
  return rows[0];
}

async function main() {
  const databaseUrl = requireDevelopmentTarget();
  const adminEmail = process.env.DEMO_ADMIN_EMAIL || 'demo-admin@poshaak.local';
  const adminPassword = secret('DEMO_ADMIN_PASSWORD', 24);
  const adminTotpSecret = process.env.DEMO_ADMIN_TOTP_SECRET || generateTotpSecret();
  const candidateEmail = process.env.DEMO_CANDIDATE_EMAIL || 'demo-seller-candidate@poshaak.local';
  const candidatePassword = secret('DEMO_CANDIDATE_PASSWORD', 24);
  const moderatorEmail = process.env.DEMO_MODERATOR_EMAIL || 'demo-moderator@poshaak.local';
  const moderatorPassword = secret('DEMO_MODERATOR_PASSWORD', 24);
  const moderatorTotpSecret = process.env.DEMO_MODERATOR_TOTP_SECRET || generateTotpSecret();
  const payoutKeys = payoutKeyConfiguration();
  const port = process.env.PORT || '3000';
  const generated = {
    DEMO_DATABASE_URL: databaseUrl,
    DATABASE_URL: databaseUrl,
    DEMO_ADMIN_EMAIL: adminEmail,
    DEMO_ADMIN_PASSWORD: adminPassword,
    DEMO_ADMIN_TOTP_SECRET: adminTotpSecret,
    DEMO_CANDIDATE_EMAIL: candidateEmail,
    DEMO_CANDIDATE_PASSWORD: candidatePassword,
    DEMO_MODERATOR_EMAIL: moderatorEmail,
    DEMO_MODERATOR_PASSWORD: moderatorPassword,
    DEMO_MODERATOR_TOTP_SECRET: moderatorTotpSecret,
    NODE_ENV: 'development',
    DEV_FAKES: '1',
    CHALLENGE_VERIFIER_ADAPTER: 'fake',
    EMAIL_CODE_RESEND_SECONDS: '1',
    CORS_ORIGINS: 'http://127.0.0.1:5173,http://localhost:5173',
    PORT: port,
    WORKER_MODE: 'embedded',
    PAYMENTS_ENABLED: '1',
    PAYMENT_GATEWAY_PROVIDER: 'fake',
    FAKE_GATEWAY_WEBHOOK_SECRET: secret('FAKE_GATEWAY_WEBHOOK_SECRET', 48),
    PAYMENT_WEBHOOK_URL: `http://127.0.0.1:${port}/api/webhooks/payments/fake`,
    PUBLIC_BASE_URL: 'http://127.0.0.1:5173',
    PUBLIC_SPA_ENTRY_URL: 'http://127.0.0.1:5173/src/main.jsx',
    MEDIA_STORAGE_ADAPTER: 'local-disk',
    REDIS_URL: process.env.REDIS_URL && !/CHANGE_ME|EXAMPLE/i.test(process.env.REDIS_URL) ? process.env.REDIS_URL : 'redis://127.0.0.1:6379/2',
    JWT_ACCESS_SECRET: secret('JWT_ACCESS_SECRET', 48),
    EMAIL_QUEUE_ENCRYPTION_SECRET: secret('EMAIL_QUEUE_ENCRYPTION_SECRET', 48),
    STAFF_TOTP_ENCRYPTION_SECRET: secret('STAFF_TOTP_ENCRYPTION_SECRET', 48),
    PAYOUT_ENCRYPTION_ACTIVE_KEY_ID: payoutKeys.activeKeyId,
    PAYOUT_ENCRYPTION_KEYS_JSON: payoutKeys.keysJson,
  };
  Object.assign(process.env, generated);

  const db = require('../src/db.service');
  const { hashPassword, passwordHashPool } = require('../src/lib/passwordHashPool');
  const users = require('../src/modules/users.service');
  const { generateTotpCode } = require('../src/lib/totp');
  try {
    const { rows: admins } = await db.query("SELECT id FROM users WHERE role = 'admin'");
    if (admins.length) throw new Error('A database administrator already exists. Run demo:seed only on a clean local demo database.');
    fs.writeFileSync(demoEnvPath, serializeDemoEnv(generated), { mode: 0o600 });
    const { rows: cityRows } = await db.query(
      `INSERT INTO cities (name, is_active) VALUES ('Lahore Demo', true)
       ON CONFLICT (name) DO UPDATE SET is_active = true RETURNING id`
    );
    await db.query(
      `INSERT INTO supported_delivery_cities (city_id, active)
       VALUES ($1, true)
       ON CONFLICT (city_id) DO UPDATE SET active = true, updated_at = now()`,
      [cityRows[0].id]
    );
    const { rows: categoryRows } = await db.query(
      `INSERT INTO main_categories (name) VALUES ('Women Demo')
       ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`
    );
    const { rows: subCategoryRows } = await db.query(
      `INSERT INTO sub_categories (main_category_id, name, is_active) VALUES ($1, 'Formal Demo', true)
       ON CONFLICT (main_category_id, name) DO UPDATE SET is_active = true RETURNING id`, [categoryRows[0].id]
    );
    await db.query(
      `INSERT INTO measurement_field_defs (sub_category_id, field_name, unit, display_order, required, is_active)
       VALUES ($1, 'chest demo', 'inches', 1, true, true)
       ON CONFLICT (sub_category_id, field_name) DO UPDATE SET required = true, is_active = true`, [subCategoryRows[0].id]
    );

    const { rows: candidateRows } = await db.query('SELECT id FROM users WHERE email = $1', [candidateEmail]);
    if (!candidateRows[0]) {
      const candidateHash = await hashPassword(candidatePassword);
      await db.query(
        `INSERT INTO users (full_name, phone, email, password_hash, city_id, role, email_verified_at)
         VALUES ('Demo Seller Candidate', $1, $2, $3, $4, 'buyer', now())`,
        [`+1888${Date.now().toString().slice(-9)}`, candidateEmail, candidateHash, cityRows[0].id]
      );
    }

    await users.createInitialAdmin({
      name: 'Poshaak Demo Admin', email: adminEmail, phone: '+18885550100',
      password: adminPassword, totpSecret: adminTotpSecret, totpCode: generateTotpCode(adminTotpSecret),
    });
    const moderatorHash = await hashPassword(moderatorPassword);
    await createDemoModerator({
      db,
      env: process.env,
      name: 'Poshaak Demo Moderator',
      email: moderatorEmail,
      phone: `+1888${randomInt(100000000, 1000000000)}`,
      passwordHash: moderatorHash,
      cityId: cityRows[0].id,
      totpSecret: moderatorTotpSecret,
    });
    // Do not print credentials or authenticator secrets; they remain in the ignored local env file.
    console.log('Demo data seeded in the guarded local development database. Admin, Moderator, and candidate credentials are stored in backend/.demo.env.');
    console.log(`Demo city: ${cityRows[0].id}; category: ${categoryRows[0].id}; subcategory: ${subCategoryRows[0].id}.`);
  } finally {
    await passwordHashPool.close();
    await db.pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Demo seed failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { createDemoModerator, requireDevelopmentTarget, serializeDemoEnv };
