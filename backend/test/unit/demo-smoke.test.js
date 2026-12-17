const { getDemoSizeOptionId, isLocalApiTarget, logDemoCompletion } = require('../../scripts/demo-smoke');

describe('SEC-27: demo smoke logging', () => {
  test.each([
    ['http://127.0.0.1:3000/api', true],
    ['http://localhost:3000/api', true],
    ['https://marketplace.example/api', false],
    ['not a URL', false],
  ])('accepts only local API target %s', (value, expected) => {
    expect(isLocalApiTarget(value)).toBe(expected);
  });

  test('SEC-27: logs the seller id without contact details or credentials', () => {
    const logger = { log: jest.fn() };
    const sellerId = '123e4567-e89b-42d3-a456-426614174000';

    logDemoCompletion(sellerId, logger);

    expect(logger.log).toHaveBeenCalledWith(expect.stringContaining(sellerId));
    const logged = JSON.stringify(logger.log.mock.calls);
    for (const sensitiveValue of [
      'seller@example.test',
      '+15551234567',
      '4111111111111111',
      'step-up-grant',
      'authenticator-secret',
    ]) {
      expect(logged).not.toContain(sensitiveValue);
    }
  });

  describe('Local demo listing setup', () => {
    test('uses the first active size option for a sized sub-category', async () => {
      const db = { query: jest.fn().mockResolvedValue({ rows: [{ size_system: 'alpha', size_option_id: 'size-m' }] }) };
      await expect(getDemoSizeOptionId(db, 'sub-category-id')).resolves.toBe('size-m');
      expect(db.query.mock.calls[0][1]).toEqual(['sub-category-id']);
    });

    test('does not send a size option for a sub-category that has no sizes', async () => {
      const db = { query: jest.fn().mockResolvedValue({ rows: [{ size_system: 'none', size_option_id: null }] }) };
      await expect(getDemoSizeOptionId(db, 'sub-category-id')).resolves.toBeUndefined();
    });

    test('fails clearly when a sized demo sub-category has no active option', async () => {
      const db = { query: jest.fn().mockResolvedValue({ rows: [{ size_system: 'alpha', size_option_id: null }] }) };
      await expect(getDemoSizeOptionId(db, 'sub-category-id')).rejects.toThrow('no active size option');
    });
  });
});
