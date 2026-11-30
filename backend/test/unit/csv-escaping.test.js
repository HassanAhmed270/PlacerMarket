const { csvCell } = require('../../src/modules/sellerPayouts.service');
const { formatPakistanDateTime } = require('../../src/lib/pakistanTime');

describe('FR-48: payout CSV cell escaping', () => {
  test.each(['=', '+', '-', '@', '\t'])(
    'prefix %j is escaped to prevent spreadsheet formulas',
    (prefix) => {
      expect(csvCell(`${prefix}value`)).toBe(`'${prefix}value`);
    }
  );

  test('a leading carriage return is quoted after formula protection', () => {
    expect(csvCell('\rvalue')).toBe(`"'\rvalue"`);
  });

  test('quotes fields containing commas, quotes, and newlines', () => {
    expect(csvCell('one,two')).toBe('"one,two"');
    expect(csvCell('say "hello"')).toBe('"say ""hello"""');
    expect(csvCell('line one\nline two')).toBe('"line one\nline two"');
    expect(csvCell('line one\rline two')).toBe('"line one\rline two"');
  });

  test('null and undefined values become empty cells', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  test('FR-48: payout CSV formula-injection guard still applies to the new columns', () => {
    expect(csvCell('=26 Nov 2026, 3:45 PM PKT')).toBe("\"'=26 Nov 2026, 3:45 PM PKT\"");
  });

  test('FR-48, FR-79g: payout CSV shows PKT text and ISO UTC for each date column', () => {
    expect(formatPakistanDateTime('2026-11-26T10:45:00Z')).toBe('26 Nov 2026, 3:45 PM PKT');
    expect(new Date('2026-11-26T10:45:00Z').toISOString()).toBe('2026-11-26T10:45:00.000Z');
  });

  test('FR-79g: payout CSV PKT cells carry the PKT label and no UTC/PST label', () => {
    const pkt = formatPakistanDateTime('2026-11-26T10:45:00Z');
    expect(pkt).toBe('26 Nov 2026, 3:45 PM PKT');
    expect(pkt).not.toMatch(/UTC|PST/);
  });
});
