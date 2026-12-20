/**
 * middleware/errorHandler.js
 *
 * Mount LAST in app.js, after all routers. Every custom error type in
 * lib/errors.js carries a statusCode; unknown failures become a generic 500.
 * Unknown server errors are logged with a request ID, never returned raw.
 */
const { logger } = require('../lib/logger');

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (['55P03', '40P01', '40001'].includes(err.code)) {
    const route = typeof req.route?.path === 'string'
      ? `${req.baseUrl || ''}${req.route.path}`
      : 'unknown';
    logger.warn('Database busy', { code: err.code, route });
    res.setHeader('Retry-After', '1');
    return res.status(503).json({ code: 'busy_try_again' });
  }

  const parserStatus = err.type === 'entity.too.large'
    ? 413
    : err instanceof SyntaxError && 'body' in err ? 400 : null;
  const statusCode = parserStatus || err.statusCode || 500;
  const knownError = !parserStatus && (statusCode < 500 || statusCode === 501);
  const message = knownError
    ? err.name === 'NotFoundError'
      ? err.message.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, '[id hidden]')
      : err.message
    : statusCode === 413 ? 'Request body too large'
      : statusCode === 400 ? 'Invalid request body' : 'Internal server error';
  const body = { error: message };
  if (statusCode < 500 && typeof err.code === 'string') {
    body.code = err.entity === 'listing' ? 'listing_not_found'
      : err.entity === 'order' ? 'order_not_found'
      : err.code;
  }
  if (statusCode < 500 && err.name === 'NotFoundError' && typeof err.entity === 'string') {
    body.entity = err.entity;
  }
  if (statusCode < 500 && Array.isArray(err.blockers)) body.blockers = err.blockers;
  if (statusCode >= 500) body.requestId = req.requestId;
  if (err.frCode) body.frCode = err.frCode; // NotYetSpecifiedError
  if (statusCode >= 500) {
    logger.error('Request failed', {
      requestId: req.requestId,
      errorName: err.name || 'Error',
      code: err.code || 'unknown',
    });
  }
  res.status(statusCode).json(body);
}

module.exports = errorHandler;
