const express = require('express');
const { Router } = express;
const { ValidationError } = require('../lib/errors');
const { createRateLimiter } = require('../middleware/rateLimit');
const { recordWebVital } = require('../lib/metrics');

const RUM_ROUTE_PATTERNS = Object.freeze([
  '/',
  '/search',
  '/categories',
  '/category/:id',
  '/checkout/soon',
  '/login',
  '/listing/:id',
]);

const rumLimiter = createRateLimiter({
  category: 'rum',
  ipMax: 60,
  accountMax: 60,
  windowSeconds: 60,
});

const router = Router();

router.post(
  '/',
  rumLimiter,
  (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ValidationError('RUM payload must be a JSON object.');
    }
    const keys = Object.keys(body);
    if (keys.length !== 3 || !keys.includes('metric') || !keys.includes('value') || !keys.includes('route')) {
      throw new ValidationError('RUM payload must contain only metric, value and route.');
    }
    if (!['LCP', 'CLS', 'INP', 'FID', 'FCP', 'TTFB'].includes(body.metric)) {
      throw new ValidationError('Unknown RUM metric.');
    }
    if (typeof body.value !== 'number' || !Number.isFinite(body.value) ||
        body.value < 0 || body.value > 60000 ||
        (body.metric === 'CLS' && body.value > 10)) {
      throw new ValidationError('RUM value is out of range.');
    }
    if (!RUM_ROUTE_PATTERNS.includes(body.route)) {
      throw new ValidationError('Unknown RUM route.');
    }
    recordWebVital(body.metric, body.value, body.route);
    res.set('Cache-Control', 'no-store');
    return res.status(204).end();
  }
);

module.exports = router;
module.exports.RUM_ROUTE_PATTERNS = RUM_ROUTE_PATTERNS;
