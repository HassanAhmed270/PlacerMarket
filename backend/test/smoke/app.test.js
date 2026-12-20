const request = require('supertest');

// db.service.js constructs a pg Pool at require time but doesn't connect
// until a query actually runs — safe to require the real app here as long
// as the routes under test don't touch the DB.
const app = require('../../src/app');
const users = require('../../src/modules/users.service');
const { setSharedRedisClient } = require('../../src/lib/redis');

const smokeCounters = new Map();
setSharedRedisClient({
  isOpen: true,
  async eval(_script, { keys }) {
    return keys.map((key) => {
      const count = (smokeCounters.get(key) || 0) + 1;
      smokeCounters.set(key, count);
      return count;
    });
  },
});

describe('smoke: app boots and routes respond', () => {
  test('SEC-23: app sets Helmet security headers and CSP (no DB touch)', async () => {
    const res = await request(app).get('/api/catalog/condition-types');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(['brand_new', 'pre_owned', 'custom_made', 'replica']);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain('default-src');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/i);
  });

  test('SEC-22: CORS protects API routes without blocking fake-gateway requests', async () => {
    const apiResponse = await request(app)
      .get('/api/catalog/condition-types')
      .set('Origin', 'https://unlisted.invalid');
    expect(apiResponse.status).toBe(403);

    app.post('/fake-gateway/__cors_probe', (_req, res) => res.sendStatus(204));
    const fakeCheckoutResponse = await request(app)
      .post('/fake-gateway/__cors_probe')
      .set('Origin', 'http://127.0.0.1:3000')
      .type('form')
      .send({ scenario: 'success' });
    expect(fakeCheckoutResponse.status).toBe(204);
  });

  test('FR-01, SEC-01, SEC-16: registration rejects client password hashes and accepts only validated fields', async () => {
    const register = jest.spyOn(users, 'registerUser')
      .mockResolvedValueOnce({ id: 'new-user' }).mockResolvedValueOnce(null);
    const verification = jest.spyOn(users, 'requestEmailVerification').mockResolvedValue({ accepted: true });
    const rejected = await request(app).post('/api/users/register').send({ passwordHash: 'client-controlled' });
    expect(rejected.status).toBe(400);
    expect(register).not.toHaveBeenCalled();

    const accepted = await request(app).post('/api/users/register').send({
      name: 'Test Buyer', phone: '+14155550123', email: ' TEST@EXAMPLE.TEST ',
      password: 'long-enough-test-password', extra: 'not-forwarded',
    });
    expect(accepted.status).toBe(400);
    expect(register).not.toHaveBeenCalled();

    const valid = await request(app).post('/api/users/register').send({
      name: 'Test Buyer', phone: '+14155550123', email: ' TEST@EXAMPLE.TEST ',
      password: 'long-enough-test-password',
    });
    expect(valid.status).toBe(202);
    expect(valid.body).toEqual({ message: 'Registration request received.' });
    expect(register).toHaveBeenCalledWith({
      name: 'Test Buyer', phone: '+14155550123', email: 'test@example.test',
      password: 'long-enough-test-password', cityId: null,
    });
    expect(JSON.stringify(valid.body)).not.toContain('password_hash');
    const duplicate = await request(app).post('/api/users/register').send({
      name: 'Test Buyer', phone: '+14155550123', email: ' TEST@EXAMPLE.TEST ',
      password: 'long-enough-test-password',
    });
    expect({ status: duplicate.status, body: duplicate.body }).toEqual({ status: valid.status, body: valid.body });
    expect(register).toHaveBeenCalledTimes(2);
    expect(verification).toHaveBeenCalledTimes(2);
    register.mockRestore();
    verification.mockRestore();
  });

  test('SEC-16: login validates its boundary and does not accept extra fields', async () => {
    const authenticate = jest.spyOn(users, 'authenticate').mockResolvedValue({ token: 'unused-test-token' });
    const res = await request(app).post('/api/users/login').send({
      email: 'buyer@example.test', password: 'long-enough-test-password', role: 'admin',
    });
    expect(res.status).toBe(400);
    expect(authenticate).not.toHaveBeenCalled();
    authenticate.mockRestore();
  });

  test('SEC-25: rejects JSON bodies larger than the explicit one-megabyte limit', async () => {
    const res = await request(app).post('/api/users/register').send({ data: 'x'.repeat(1024 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'Request body too large' });
  });

  test('POST /api/listings without auth returns 401 (requireAuth middleware)', async () => {
    const res = await request(app).post('/api/listings').send({});
    expect(res.status).toBe(401);
  });

  test('a POST with no body still gives handlers an empty req.body (Express 5 leaves it undefined)', async () => {
    app.post('/__probe', (req, res) => res.json({ reason: req.body.reason ?? null }));
    const res = await request(app).post('/__probe');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ reason: null });
  });

  test('a rejected async handler (no wrapper) reaches the error handler with its status', async () => {
    const { NotFoundError } = require('../../src/lib/errors');
    app.get('/__boom', async () => { throw new NotFoundError('order', 'x'); });
    const res = await request(app).get('/__boom');
    expect(res.status).toBe(404);
  });

  test('unknown route falls through to Express 404, not a crash', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
  });

  test('Stage 8 dev outbox endpoint does not exist without DEV_FAKES opt-in', async () => {
    const res = await request(app).get('/api/dev/outbox');
    if (process.env.NODE_ENV !== 'production' && process.env.DEV_FAKES === '1') {
      expect(res.status).toBe(200);
    } else {
      expect(res.status).toBe(404);
    }
  });
});

describe('registration and reset challenge tokens', () => {
  const { createChallengeVerifier } = require('../../src/lib/adapters/challengeVerifier');
  const envKeys = ['NODE_ENV', 'CHALLENGE_VERIFIER_ADAPTER', 'ALLOW_FAKE_ADAPTERS', 'DEV_FAKES'];
  const registrationPassword = ['long-enough-test', 'password'].join('-');

  function saveChallengeConfiguration() {
    const previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    const previousVerifier = app.locals.challengeVerifier;
    return () => {
      if (previousVerifier === undefined) delete app.locals.challengeVerifier;
      else app.locals.challengeVerifier = previousVerifier;
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    };
  }

  function registrationBody() {
    return {
      name: 'Test Buyer',
      phone: '+14155550123',
      email: 'buyer@example.test',
      password: registrationPassword,
    };
  }

  test('FR-01, SEC-16: registration verifies an optional challenge before creating a user', async () => {
    const restore = saveChallengeConfiguration();
    const register = jest.spyOn(users, 'registerUser').mockResolvedValue({ id: 'new-user' });
    const verification = jest.spyOn(users, 'requestEmailVerification').mockResolvedValue({ accepted: true });
    const token = 't'.repeat(4096);
    const verify = jest.fn().mockResolvedValue({ verified: true });
    try {
      process.env.NODE_ENV = 'test';
      process.env.CHALLENGE_VERIFIER_ADAPTER = 'fake';
      process.env.ALLOW_FAKE_ADAPTERS = 'true';
      app.locals.challengeVerifier = createChallengeVerifier({
        adapter: { kind: 'fake', verify },
        allowFake: true,
      });

      smokeCounters.clear();
      const response = await request(app).post('/api/users/register')
        .set('X-Forwarded-For', '198.51.100.9')
        .send({ ...registrationBody(), challengeToken: token });

      expect(response.status).toBe(202);
      expect(verify).toHaveBeenCalledWith({ token, ip: '198.51.100.9' });
      expect(register).toHaveBeenCalledWith({
        ...registrationBody(),
        cityId: null,
      });
      expect(verification).toHaveBeenCalledWith('buyer@example.test');
    } finally {
      register.mockRestore();
      verification.mockRestore();
      restore();
    }
  });

  test('FR-01, SEC-16: provider challenge failures block registration and email jobs', async () => {
    const restore = saveChallengeConfiguration();
    const register = jest.spyOn(users, 'registerUser').mockResolvedValue({ id: 'new-user' });
    const verification = jest.spyOn(users, 'requestEmailVerification').mockResolvedValue({ accepted: true });
    const verify = jest.fn().mockResolvedValue({ verified: false });
    const failedToken = ['invalid', 'token'].join('-');
    const postRegistration = (body, ip) => {
      smokeCounters.clear();
      return request(app).post('/api/users/register')
        .set('X-Forwarded-For', ip)
        .send(body);
    };
    try {
      process.env.NODE_ENV = 'test';
      process.env.CHALLENGE_VERIFIER_ADAPTER = 'provider';
      app.locals.challengeVerifier = createChallengeVerifier({
        adapter: { kind: 'live', verify },
        production: true,
      });

      const rejected = await postRegistration(
        { ...registrationBody(), challengeToken: failedToken },
        '198.51.100.10',
      );
      expect(rejected.status).toBe(400);
      expect(rejected.body).toEqual({ error: 'Verification failed. Please try again.', code: 'invalid_credentials' });
      expect(register).not.toHaveBeenCalled();
      expect(verification).not.toHaveBeenCalled();
      expect(verify).toHaveBeenCalledWith({ token: failedToken, ip: '198.51.100.10' });

      verify.mockClear();
      const missing = await postRegistration(registrationBody(), '198.51.100.11');
      expect(missing.status).toBe(400);
      expect(missing.body).toEqual({ error: 'Verification failed. Please try again.', code: 'invalid_credentials' });
      expect(verify).not.toHaveBeenCalled();
      expect(register).not.toHaveBeenCalled();
      expect(verification).not.toHaveBeenCalled();

      const unsupported = await postRegistration(
        { ...registrationBody(), extra: true },
        '198.51.100.12',
      );
      expect(unsupported.status).toBe(400);
      expect(unsupported.body).toEqual({ error: 'Request contains unsupported fields', code: 'validation_failed' });
      expect(verify).not.toHaveBeenCalled();

      const invalidTokens = [
        { challengeToken: 't'.repeat(4097) },
        { challengeToken: 123 },
      ];
      for (const [index, invalidToken] of invalidTokens.entries()) {
        const invalid = await postRegistration(
          { ...registrationBody(), ...invalidToken },
          `198.51.100.${13 + index}`,
        );
        expect(invalid.status).toBe(400);
        expect(invalid.body.error).toBe('A valid challenge response is required');
      }
      expect(verify).not.toHaveBeenCalled();
      expect(register).not.toHaveBeenCalled();
      expect(verification).not.toHaveBeenCalled();
    } finally {
      register.mockRestore();
      verification.mockRestore();
      restore();
    }
  });

  test('FR-83g, SEC-16: forgot-password accepts and ignores a bounded challenge token', async () => {
    const reset = jest.spyOn(users, 'requestPasswordReset').mockResolvedValue({ accepted: true });
    const ignoredToken = ['ignored', 'token'].join('-');
    const postReset = (body) => {
      smokeCounters.clear();
      return request(app).post('/api/users/password/forgot').send(body);
    };
    try {
      const withToken = await postReset({ email: 'buyer@example.test', challengeToken: ignoredToken });
      const withoutToken = await postReset({ email: 'buyer@example.test' });
      expect(withToken.status).toBe(202);
      expect(withToken.body).toEqual(withoutToken.body);
      expect(withoutToken.status).toBe(202);
      expect(reset).toHaveBeenCalledTimes(2);
      expect(reset).toHaveBeenNthCalledWith(1, 'buyer@example.test');

      for (const challengeToken of ['t'.repeat(4097), 123]) {
        const invalid = await postReset({ email: 'buyer@example.test', challengeToken });
        expect(invalid.status).toBe(400);
        expect(invalid.body.error).toBe('A valid challenge response is required');
      }
      expect(reset).toHaveBeenCalledTimes(2);
    } finally {
      reset.mockRestore();
    }
  });
});
