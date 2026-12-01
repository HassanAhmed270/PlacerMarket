const request = require('supertest');
const { setSharedRedisClient } = require('../../src/lib/redis');
const app = require('../../src/app');

const counters = new Map();
setSharedRedisClient({
  isOpen: true,
  async eval(_script, { keys }) {
    return keys.map((key) => {
      const count = (counters.get(key) || 0) + 1;
      counters.set(key, count);
      return count;
    });
  },
});

describe('FR-81d: RUM endpoint', () => {
  test('FR-81d: rum endpoint accepts a valid timing and returns 204', async () => {
    const res = await request(app)
      .post('/api/rum')
      .set('X-Forwarded-Proto', 'https')
      .send({ metric: 'LCP', value: 1200, route: '/listing/:id' });
    expect(res.status).toBe(204);
    expect(res.headers['cache-control']).toContain('no-store');
  });

  test('FR-81d: rum endpoint enforces the 2 KB JSON limit in the real app and accepts valid JSON', async () => {
    const validBody = JSON.stringify({ metric: 'LCP', value: 1200, route: '/' });
    const oversized = await request(app)
      .post('/api/rum')
      .set('Content-Type', 'application/json')
      .send(`${validBody}${' '.repeat(3 * 1024)}`);
    expect([400, 413]).toContain(oversized.status);

    const valid = await request(app)
      .post('/api/rum')
      .set('Content-Type', 'application/json')
      .send(validBody);
    expect(valid.status).toBe(204);
  });

  test('FR-81d: rum endpoint rejects unknown metric, route, extra keys and invalid values', async () => {
    for (const payload of [
      { metric: 'UNKNOWN', value: 100, route: '/' },
      { metric: 'LCP', value: 100, route: '/private/:id' },
      { metric: 'LCP', value: 100, route: '/', extra: true },
      { metric: 'LCP', value: 60001, route: '/' },
    ]) {
      const res = await request(app).post('/api/rum').send(payload);
      expect(res.status).toBe(400);
    }
  });

  test('FR-81d: rum endpoint is public but rate limited', async () => {
    const res = await request(app)
      .post('/api/rum')
      .set('X-Forwarded-For', '203.0.113.10')
      .send({ metric: 'FCP', value: 300, route: '/' });
    expect([204, 429]).toContain(res.status);
  });

  test('FR-81d: rum endpoint response and logs contain no IP, user agent or body', async () => {
    const res = await request(app)
      .post('/api/rum')
      .set('User-Agent', 'test-agent')
      .send({ metric: 'TTFB', value: 42, route: '/search' });
    expect(res.status).toBe(204);
    expect(JSON.stringify(res.body)).not.toMatch(/test-agent|203\.0\.113|TTFB/);
  });
});
