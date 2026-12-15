const express = require('express');
const request = require('supertest');
const router = require('../../src/routes/config.routes');

describe('FR-91 public feature configuration', () => {
  const originalEnvironment = {
    NODE_ENV: process.env.NODE_ENV,
    LISTING_REVISIONS_ENABLED: process.env.LISTING_REVISIONS_ENABLED,
    PAYMENTS_ENABLED: process.env.PAYMENTS_ENABLED,
  };
  const app = express().use('/api/config', router);

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test('returns only the two booleans and caches publicly for 60 seconds', async () => {
    process.env.NODE_ENV = 'production';
    process.env.LISTING_REVISIONS_ENABLED = '0';
    process.env.PAYMENTS_ENABLED = '1';

    const response = await request(app).get('/api/config/features').expect(200);

    expect(response.headers['cache-control']).toBe('public, max-age=60');
    expect(response.body).toEqual({ listingRevisions: false, payments: true });
    expect(Object.keys(response.body).sort()).toEqual(['listingRevisions', 'payments']);
  });
});
