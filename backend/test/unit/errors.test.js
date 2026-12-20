const {
  NotYetSpecifiedError, NotImplementedError, NotFoundError,
  ValidationError, ForbiddenError, ConflictError, UnprocessableEntityError,
} = require('../../src/lib/errors');

describe('lib/errors statusCode mapping (consumed by middleware/errorHandler.js)', () => {
  test('NotYetSpecifiedError is 501 and carries the FR code', () => {
    const err = new NotYetSpecifiedError('FR-33b', 'refusal-at-door flow undefined');
    expect(err.statusCode).toBe(501);
    expect(err.frCode).toBe('FR-33b');
    expect(err.message).toContain('FR-33b');
  });

  test('NotImplementedError is 501 but carries no FR code (decided, just not written)', () => {
    const err = new NotImplementedError('authenticate()');
    expect(err.statusCode).toBe(501);
    expect(err.frCode).toBeUndefined();
  });

  test('NotFoundError is 404', () => {
    expect(new NotFoundError('order', 'abc-123').statusCode).toBe(404);
  });

  test('ValidationError is 400', () => {
    expect(new ValidationError('bad input').statusCode).toBe(400);
  });

  test('ForbiddenError is 403', () => {
    expect(new ForbiddenError('nope').statusCode).toBe(403);
  });

  test.each([
    ['users', () => new ForbiddenError('Login required', 'auth_required'), 403, 'auth_required'],
    ['auth', () => new ForbiddenError('Authenticator enrollment required', 'step_up_required'), 403, 'step_up_required'],
    ['listings', () => new NotFoundError('listing', '123e4567-e89b-42d3-a456-426614174000'), 404, 'not_found'],
    ['discovery', () => new NotFoundError('listing', '123e4567-e89b-42d3-a456-426614174000'), 404, 'not_found'],
    ['reservations', () => new ConflictError('Listing is already reserved or sold.', 'listing_unavailable'), 409, 'listing_unavailable'],
    ['reservations', () => new UnprocessableEntityError('Delivery is not available in the selected city.', 'delivery_unavailable'), 422, 'delivery_unavailable'],
    ['payments', () => new ConflictError('Payments disabled', 'payments_disabled'), 409, 'payments_disabled'],
    ['orders', () => new NotFoundError('order', '123e4567-e89b-42d3-a456-426614174000'), 404, 'not_found'],
    ['disputes', () => new ValidationError('Complaint window closed', 'dispute_window_closed'), 400, 'dispute_window_closed'],
    ['media', () => new ValidationError('Unsupported image', 'upload_rejected'), 400, 'upload_rejected'],
    ['returnRequests', () => new ConflictError('Return window closed', 'dispute_window_closed'), 409, 'dispute_window_closed'],
    ['reviews', () => new ConflictError('Review window closed', 'dispute_window_closed'), 409, 'dispute_window_closed'],
    ['payments', () => new ConflictError('Refund denied', 'refund_not_allowed'), 409, 'refund_not_allowed'],
    ['payments', () => new ConflictError('The manual refund request has expired.', 'refund_not_allowed'), 409, 'refund_not_allowed'],
    ['users', () => new ValidationError('The reset token is invalid or expired.', 'link_expired'), 400, 'link_expired'],
  ])('%s main failure carries status and code', (_area, create, status, code) => {
    const err = create();
    expect(err.statusCode).toBe(status);
    expect(err.code).toBe(code);
  });

  test('optional codes preserve default validation and entity metadata', () => {
    expect(new ValidationError('bad input').code).toBe('validation_failed');
    expect(new ForbiddenError('nope').code).toBe('not_allowed');
    expect(new ConflictError('exists').code).toBe('already_exists');
    expect(new UnprocessableEntityError('bad state').code).toBe('validation_failed');
    expect(new NotFoundError('listing', '123e4567-e89b-42d3-a456-426614174000')).toMatchObject({
      code: 'not_found',
      entity: 'listing',
    });
  });
});
