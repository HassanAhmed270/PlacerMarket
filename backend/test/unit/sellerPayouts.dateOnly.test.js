const { dateOnly } = require('../../src/modules/sellerPayouts.service');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

describe('FR-48: payout DATE formatting', () => {
  test('formats an ISO UTC midnight Date as the UTC calendar date', () => {
    expect(dateOnly(new Date('2026-11-16T00:00:00Z'))).toBe('2026-11-16');
  });

  test('formats the original local-midnight Date fixture when the process timezone is UTC', () => {
    const output = execFileSync(process.execPath, [
      '-e',
      "const { dateOnly } = require('./src/modules/sellerPayouts.service'); process.stdout.write(dateOnly(new Date(2026, 10, 16)));",
    ], {
      cwd: path.resolve(__dirname, '../..'),
      env: { ...process.env, TZ: 'UTC' },
      encoding: 'utf8',
    });
    expect(output).toBe('2026-11-16');
  });

  test('formats an ISO UTC late-evening Date as the UTC calendar date', () => {
    expect(dateOnly(new Date('2026-11-16T23:59:00Z'))).toBe('2026-11-16');
  });

  test('formats a YYYY-MM-DD string', () => {
    expect(dateOnly('2026-11-16')).toBe('2026-11-16');
  });

  test('returns null for null and undefined', () => {
    expect(dateOnly(null)).toBeNull();
    expect(dateOnly(undefined)).toBeNull();
  });

  test.each(['Asia/Karachi', 'Pacific/Pago_Pago', 'UTC'])(
    'keeps DATE strings and UTC Date values stable under %s',
    (timezone) => {
      const output = execFileSync(process.execPath, [
        '-e',
        "const { dateOnly } = require('./src/modules/sellerPayouts.service'); process.stdout.write(JSON.stringify([dateOnly('2026-11-30'), dateOnly(new Date('2026-11-30T00:00:00Z'))]));",
      ], {
        cwd: path.resolve(__dirname, '../..'),
        env: { ...process.env, TZ: timezone },
        encoding: 'utf8',
      });
      expect(JSON.parse(output)).toEqual(['2026-11-30', '2026-11-30']);
    }
  );
});
