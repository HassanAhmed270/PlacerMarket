const crypto = require('node:crypto');
const db = require('../../src/db.service');
const request = require('supertest');
const app = require('../../src/app');
const { signAccessToken } = require('../../src/lib/jwt');
const { getSharedRedisClient, setSharedRedisClient } = require('../../src/lib/redis');
const nextTestPhone = require('../helpers/testPhone');
const { createFixture } = require('./fixtures');

describe('user city selection on PostgreSQL', () => {
  let fixture;
  let previousJwtSecret;
  const createdCityIds = [];
  const originalRedisClient = getSharedRedisClient();
  const jwtSecret = 'integration-city-selection-secret-with-32-bytes';

  beforeAll(() => {
    setSharedRedisClient({ isOpen: true, eval: async () => [1, 1] });
  });

  afterAll(() => setSharedRedisClient(originalRedisClient));

  beforeEach(async () => {
    fixture = await createFixture();
    previousJwtSecret = process.env.JWT_ACCESS_SECRET;
    process.env.JWT_ACCESS_SECRET = jwtSecret;
  });

  afterEach(async () => {
    try {
      if (fixture) await fixture.cleanup();
      for (const cityId of createdCityIds.splice(0)) {
        await db.query('DELETE FROM cities WHERE id = $1', [cityId]);
      }
    } finally {
      if (previousJwtSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
      else process.env.JWT_ACCESS_SECRET = previousJwtSecret;
    }
  });

  function tokenFor(userId) {
    return signAccessToken(userId, { secret: jwtSecret });
  }

  async function createCity(name, active = true) {
    const { rows } = await db.query(
      'INSERT INTO cities (name, is_active) VALUES ($1, $2) RETURNING id',
      [name, active]
    );
    createdCityIds.push(rows[0].id);
    return rows[0].id;
  }

  test('FR-03: authenticated users can set a city once, receive it from me, and cannot change it again within 30 days', async () => {
    const cityId = await createCity(`City selection ${fixture.suffix}`);
    const response = await request(app)
      .patch('/api/users/me/city')
      .set('Authorization', `Bearer ${tokenFor(fixture.userId)}`)
      .send({ cityId })
      .expect(200);
    expect(response.body).toEqual({ cityId, cityName: `City selection ${fixture.suffix}` });

    const { rows: userRows } = await db.query(
      'SELECT city_id, city_changed_at FROM users WHERE id = $1',
      [fixture.userId]
    );
    expect(userRows[0].city_id).toBe(cityId);
    expect(userRows[0].city_changed_at).toBeInstanceOf(Date);
    const { rows: audits } = await db.query(
      `SELECT action, metadata FROM money_audit_events
       WHERE actor_id = $1 AND action = 'user_city_changed'`,
      [fixture.userId]
    );
    expect(audits).toEqual(expect.arrayContaining([
      expect.objectContaining({ metadata: expect.objectContaining({ cityId }) }),
    ]));

    const otherCityId = await createCity(`Second city ${fixture.suffix}`);
    await request(app)
      .patch('/api/users/me/city')
      .set('Authorization', `Bearer ${tokenFor(fixture.userId)}`)
      .send({ cityId: otherCityId })
      .expect(409)
      .expect(({ body }) => expect(body.error).toMatch(/30 days/));
    const { rows: untouched } = await db.query('SELECT city_id FROM users WHERE id = $1', [fixture.otherUserId]);
    expect(untouched[0].city_id).toBe(fixture.cityId);

    const me = await request(app)
      .get('/api/users/me')
      .set('Authorization', `Bearer ${tokenFor(fixture.userId)}`)
      .expect(200);
    expect(me.body).toMatchObject({
      id: fixture.userId,
      cityId,
      cityName: `City selection ${fixture.suffix}`,
      emailVerified: false,
    });
    expect(me.headers['cache-control']).toBe('private, no-store');

    const otherMe = await request(app)
      .get('/api/users/me')
      .set('Authorization', `Bearer ${tokenFor(fixture.otherUserId)}`)
      .expect(200);
    expect(otherMe.body).toMatchObject({
      id: fixture.otherUserId,
      cityId: fixture.cityId,
      emailVerified: false,
    });
  });

  test('FR-03: invalid and inactive cities are rejected by city selection and registration', async () => {
    const inactiveCityId = await createCity(`Inactive city ${fixture.suffix}`, false);
    const token = tokenFor(fixture.userId);
    await request(app).patch('/api/users/me/city').set('Authorization', `Bearer ${token}`)
      .send({ cityId: crypto.randomUUID() }).expect(400);
    await request(app).patch('/api/users/me/city').set('Authorization', `Bearer ${token}`)
      .send({ cityId: inactiveCityId }).expect(400);
    await request(app).patch('/api/users/me/city').set('Authorization', `Bearer ${token}`)
      .send({ cityId: fixture.cityId, extra: true }).expect(400);

    for (const cityId of [crypto.randomUUID(), inactiveCityId]) {
      await request(app).post('/api/users/register').send({
        name: 'City validation',
        phone: nextTestPhone(),
        email: `city-validation-${crypto.randomUUID()}@example.invalid`,
        password: ['valid-integration-', 'password'].join(''),
        cityId,
      }).expect(400);
    }
  });

  test('FR-03, FR-04: city selection requires authentication and city listing contains active cities only', async () => {
    await request(app).patch('/api/users/me/city').send({ cityId: fixture.cityId }).expect(401);
    const inactiveCityId = await createCity(`Hidden city ${fixture.suffix}`, false);
    const response = await request(app).get('/api/users/cities').expect(200);
    expect(response.body).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: fixture.cityId }),
    ]));
    expect(response.body).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: inactiveCityId }),
    ]));
  });
});
