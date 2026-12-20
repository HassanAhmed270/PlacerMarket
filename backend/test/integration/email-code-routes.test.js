const request = require('supertest');
const { createHmac, randomUUID } = require('node:crypto');
const app = require('../../src/app');
const db = require('../../src/db.service');
const { getSecurityLimits } = require('../../src/config');
const { addressDigest, hashCode } = require('../../src/lib/emailCodeDelivery');
const { signAccessToken } = require('../../src/lib/jwt');
const { getSharedRedisClient, setSharedRedisClient } = require('../../src/lib/redis');
const nextTestPhone = require('../helpers/testPhone');

describe('FR-83d: email code routes update attempt limits with PostgreSQL', () => {
  const userId = randomUUID();
  const otherUserId = randomUUID();
  const email = `email-code-${randomUUID()}@example.test`;
  const otherEmail = `email-code-other-${randomUUID()}@example.test`;
  const deviceId = `integration-${randomUUID()}`;
  const validCode = '246810';
  const envKeys = ['JWT_ACCESS_SECRET'];
  let previousEnv;
  let previousRedis;

  async function createCode(purpose, code) {
    const loginAttemptId = randomUUID();
    const { rows } = await db.query(
      `INSERT INTO email_login_codes
         (login_attempt_id, user_id, email_digest, code_hash, expires_at, purpose)
       VALUES ($1, $2, $3, $4, now() + interval '5 minutes', $5)
       RETURNING id`,
      [loginAttemptId, userId, addressDigest(email), hashCode(code), purpose]
    );
    return { id: rows[0].id, loginAttemptId };
  }

  async function postLoginCode(loginAttemptId, code) {
    return request(app).post('/api/users/login/verify-email-code')
      .set('x-device-id', deviceId)
      .send({ email, loginAttemptId, code });
  }

  async function postVerificationCode(code) {
    return request(app).post('/api/users/email/verification/confirm')
      .send({ email, code });
  }

  async function expectAttemptState(id, attempts, consumed) {
    const { rows } = await db.query(
      'SELECT attempts_used, consumed_at FROM email_login_codes WHERE id = $1',
      [id]
    );
    expect(rows[0]).toMatchObject({ attempts_used: attempts });
    expect(Boolean(rows[0].consumed_at)).toBe(consumed);
  }

  beforeAll(async () => {
    previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    previousRedis = getSharedRedisClient();
    process.env.JWT_ACCESS_SECRET = 'integration-email-code-jwt-secret-at-least-thirty-two-bytes';
    setSharedRedisClient({
      isOpen: true,
      eval: async (script) => {
        if (script.includes('local failures = redis.call')) return 0;
        if (script.includes('local count = redis.call')) return 1;
        return [1, 1];
      },
    });
    await db.query(
      `INSERT INTO users (id, full_name, phone, email, password_hash, role, email_verified_at)
       VALUES ($1, 'FR-83d email-code integration user', $2, $3, 'integration-hash', 'buyer', now())`,
      [userId, nextTestPhone(), email]
    );
    await db.query(
      `INSERT INTO users (id, full_name, phone, email, password_hash, role)
       VALUES ($1, 'FR-83d unrelated integration user', $2, $3, 'integration-hash', 'buyer')`,
      [otherUserId, nextTestPhone(), otherEmail]
    );
    const deviceHash = createHmac('sha256', process.env.JWT_ACCESS_SECRET)
      .update('poshaak-auth-device-v1\0').update(`id:${deviceId}`).digest('hex');
    await db.query('INSERT INTO known_auth_devices (user_id, device_hash) VALUES ($1, $2)', [userId, deviceHash]);
  });

  afterAll(async () => {
    setSharedRedisClient(previousRedis);
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await db.query('DELETE FROM email_login_codes WHERE user_id = $1', [userId]);
    await db.query('DELETE FROM known_auth_devices WHERE user_id = $1', [userId]);
    await db.query('DELETE FROM auth_sessions WHERE user_id = $1', [userId]);
    await db.query('DELETE FROM users WHERE id = $1', [userId]);
    await db.query('DELETE FROM users WHERE id = $1', [otherUserId]);
  });

  beforeEach(async () => {
    await db.query('DELETE FROM email_login_codes WHERE user_id = $1', [userId]);
  });

  test('FR-83d: wrong login codes increment attempts and leave a non-exhausted row active', async () => {
    const code = await createCode('login', validCode);

    const response = await postLoginCode(code.loginAttemptId, '000000');

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: 'Email or code is incorrect or expired.', code: 'invalid_credentials' });
    await expectAttemptState(code.id, 1, false);
  });

  test('FR-83d: exhausted login codes are consumed and cannot be used correctly afterward', async () => {
    const code = await createCode('login', validCode);
    const maxAttempts = getSecurityLimits().EMAIL_CODE_MAX_ATTEMPTS;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const response = await postLoginCode(code.loginAttemptId, '000000');
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: 'Email or code is incorrect or expired.', code: 'invalid_credentials' });
    }
    await expectAttemptState(code.id, maxAttempts, true);

    const correctAfterExhaustion = await postLoginCode(code.loginAttemptId, validCode);
    expect(correctAfterExhaustion.status).toBe(401);
    expect(correctAfterExhaustion.body).toEqual({ error: 'Email or code is incorrect or expired.', code: 'invalid_credentials' });
  });

  test('FR-83d: correct login codes return an access token and refresh cookie', async () => {
    const code = await createCode('login', validCode);

    const response = await postLoginCode(code.loginAttemptId, validCode);

    expect(response.status).toBe(200);
    expect(response.body.accessToken).toEqual(expect.any(String));
    expect(response.headers['set-cookie']).toEqual(expect.arrayContaining([
      expect.stringMatching(/^poshaak_refresh=.*; Path=\/api\/users\/auth\/refresh; .*; HttpOnly; Secure; SameSite=Strict$/),
    ]));
    await expectAttemptState(code.id, 0, true);
  });

  test('FR-83d: wrong email-verification codes increment attempts and leave a non-exhausted row active', async () => {
    const code = await createCode('verify_email', validCode);

    const response = await postVerificationCode('000000');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'The verification code is invalid or expired.', code: 'invalid_credentials' });
    await expectAttemptState(code.id, 1, false);
  });

  test('FR-83d: exhausted email-verification codes are consumed and cannot verify afterward', async () => {
    const code = await createCode('verify_email', validCode);
    const maxAttempts = getSecurityLimits().EMAIL_CODE_MAX_ATTEMPTS;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const response = await postVerificationCode('000000');
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: 'The verification code is invalid or expired.', code: 'invalid_credentials' });
    }
    await expectAttemptState(code.id, maxAttempts, true);

    const correctAfterExhaustion = await postVerificationCode(validCode);
    expect(correctAfterExhaustion.status).toBe(400);
    expect(correctAfterExhaustion.body).toEqual({ error: 'The verification code is invalid or expired.', code: 'invalid_credentials' });
  });

  test('FR-83d: correct email-verification codes verify the address once', async () => {
    await db.query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [userId]);
    const code = await createCode('verify_email', validCode);

    const response = await postVerificationCode(validCode);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ message: 'Email address verified.' });
    await expectAttemptState(code.id, 0, true);
    const { rows } = await db.query('SELECT email_verified_at FROM users WHERE id = $1', [userId]);
    expect(rows[0].email_verified_at).toBeTruthy();

    const profile = await request(app)
      .get('/api/users/me')
      .set('Authorization', `Bearer ${signAccessToken(userId, { secret: process.env.JWT_ACCESS_SECRET })}`)
      .expect(200);
    expect(profile.body).toMatchObject({ id: userId, emailVerified: true });
    expect(profile.body).not.toHaveProperty('email_verified_at');
    expect(profile.body).not.toHaveProperty('emailVerifiedAt');

    const otherProfile = await request(app)
      .get('/api/users/me')
      .set('Authorization', `Bearer ${signAccessToken(otherUserId, { secret: process.env.JWT_ACCESS_SECRET })}`)
      .expect(200);
    expect(otherProfile.body).toMatchObject({ id: otherUserId, emailVerified: false });
    const { rows: otherRows } = await db.query(
      'SELECT email_verified_at FROM users WHERE id = $1',
      [otherUserId]
    );
    expect(otherRows[0].email_verified_at).toBeNull();
  });
});
