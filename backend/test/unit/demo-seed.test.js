const { parseEnv } = require('node:util');
const { createDemoModerator, requireDevelopmentTarget, serializeDemoEnv } = require('../../scripts/demo-seed');
const { decryptStaffTotpSecret, generateTotpSecret } = require('../../src/lib/totp');

describe('Stage 8 demo seed safety', () => {
  test('requires the explicit non-production fake opt-in', () => {
    expect(() => requireDevelopmentTarget({ DEMO_DATABASE_URL: 'postgres://localhost/poshaak_demo' }))
      .toThrow('DEV_FAKES=1');
    expect(() => requireDevelopmentTarget({ NODE_ENV: 'production', DEV_FAKES: '1', DEMO_DATABASE_URL: 'postgres://localhost/poshaak_demo' }))
      .toThrow('non-production');
  });

  test('accepts only clearly named local development databases and rejects test targets', () => {
    const env = { NODE_ENV: 'development', DEV_FAKES: '1' };
    expect(requireDevelopmentTarget({ ...env, DEMO_DATABASE_URL: 'postgres://localhost/poshaak_demo' }))
      .toBe('postgres://localhost/poshaak_demo');
    expect(() => requireDevelopmentTarget({ ...env, DEMO_DATABASE_URL: 'postgres://db.example.test/poshaak_dev' }))
      .toThrow('localhost');
    expect(() => requireDevelopmentTarget({ ...env, DEMO_DATABASE_URL: 'postgres://localhost/testing_only' }))
      .toThrow('localhost database');
  });

  test('Stage 0b: writes payout JSON in an env-file form that Node parses without altering it', () => {
    const expected = JSON.stringify({ 'demo-v1': Buffer.alloc(32, 7).toString('base64') });
    const text = serializeDemoEnv({ PAYOUT_ENCRYPTION_KEYS_JSON: expected });
    const parsed = parseEnv(text);
    expect(parsed.PAYOUT_ENCRYPTION_KEYS_JSON).toBe(expected);
    expect(JSON.parse(parsed.PAYOUT_ENCRYPTION_KEYS_JSON)).toEqual({ 'demo-v1': Buffer.alloc(32, 7).toString('base64') });
  });

  test('local demo Moderator is gated, enrolled with encrypted TOTP, and can use its first code', async () => {
    const previousKey = process.env.STAFF_TOTP_ENCRYPTION_SECRET;
    const encryptionKey = 'demo-moderator-encryption-key-material-over-32-bytes';
    process.env.STAFF_TOTP_ENCRYPTION_SECRET = encryptionKey;
    const db = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ id: 'moderator-id' }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const totpSecret = generateTotpSecret();
    try {
      await expect(createDemoModerator({
        db,
        env: {
          NODE_ENV: 'development',
          DEV_FAKES: '1',
          DEMO_DATABASE_URL: 'postgres://localhost/poshaak_demo',
        },
        name: 'Local Moderator',
        email: 'moderator@poshaak.local',
        phone: '+18885550102',
        passwordHash: 'stored-password-hash',
        cityId: 'city-id',
        totpSecret,
      })).resolves.toEqual({ id: 'moderator-id' });
      expect(db.query.mock.calls[0][0]).toContain("'moderator'");
      expect(db.query.mock.calls[1][0]).toContain('staff_totp_credentials');
      expect(db.query.mock.calls[1][0]).toContain('now(), NULL');
      const credential = db.query.mock.calls[1][1];
      expect(decryptStaffTotpSecret({
        encrypted_secret: credential[1],
        nonce: credential[2],
        auth_tag: credential[3],
        key_version: credential[4],
      }, encryptionKey)).toBe(totpSecret);
      expect(credential).toHaveLength(5);
    } finally {
      if (previousKey === undefined) delete process.env.STAFF_TOTP_ENCRYPTION_SECRET;
      else process.env.STAFF_TOTP_ENCRYPTION_SECRET = previousKey;
    }
  });

  test('local demo Moderator creation refuses production before writing an account', async () => {
    const db = { query: jest.fn() };
    await expect(createDemoModerator({
      db,
      env: {
        NODE_ENV: 'production',
        DEV_FAKES: '1',
        DEMO_DATABASE_URL: 'postgres://localhost/poshaak_demo',
      },
      name: 'Local Moderator',
      email: 'moderator@poshaak.local',
      phone: '+18885550102',
      passwordHash: 'stored-password-hash',
      cityId: 'city-id',
      totpSecret: generateTotpSecret(),
    })).rejects.toThrow('non-production');
    expect(db.query).not.toHaveBeenCalled();
  });
});
