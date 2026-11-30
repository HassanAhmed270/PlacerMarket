const fs = require('node:fs');
const path = require('node:path');
const {
  PAKISTAN_TIME_ZONE,
  formatPakistanDateTime,
  formatPakistanDate,
} = require('../../src/lib/pakistanTime');

function findOffendersInSource(source, label) {
  const offenders = [];
  const lines = source.split(/\r?\n/);
  const unambiguousBans = /toLocaleDateString|toLocaleTimeString|Intl\.DateTimeFormat|toDateString|toTimeString|toUTCString/;
  const localGetters = /\.(?:getFullYear|getMonth|getDate|getDay|getHours|getMinutes|getSeconds|getMilliseconds|getTimezoneOffset)\s*\(/;
  const localConstructor = /\bnew\s+Date\s*\(\s*(?!Date\.UTC\b)[^,\n]+,\s*[^,\n]+,\s*[^)\n]+/;
  lines.forEach((line, index) => {
    if (unambiguousBans.test(line) || localGetters.test(line) || localConstructor.test(line)) {
      offenders.push(`${label}:${index + 1}`);
    }
  });
  for (let index = 0; index < source.length;) {
    const call = source.indexOf('.toLocaleString(', index);
    if (call < 0) break;
    const open = source.indexOf('(', call);
    let depth = 0;
    let close = -1;
    for (let cursor = open; cursor < source.length; cursor += 1) {
      if (source[cursor] === '(') depth += 1;
      if (source[cursor] === ')') {
        depth -= 1;
        if (depth === 0) {
          close = cursor;
          break;
        }
      }
    }
    if (close < 0) break;
    const argumentText = source.slice(open + 1, close);
    const beforeCall = source.slice(Math.max(0, call - 100), call);
    const numericReceiver = /Number\([^)]*\)\s*$/.test(beforeCall.trim());
    const prohibited = /\b(?:timeZone|dateStyle|timeStyle|hour|minute|month|weekday|year|day|era|timeZoneName)\b\s*:/i.test(argumentText);
    if (!numericReceiver || prohibited) {
      const lineNumber = source.slice(0, call).split(/\r?\n/).length;
      offenders.push(`${label}:${lineNumber}`);
    }
    index = close + 1;
  }
  return [...new Set(offenders)].sort((a, b) => a.localeCompare(b));
}

function findBackendDateFormattingOffenders(backendDir) {
  const offenders = [];
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'test', 'dist'].includes(entry.name)) walk(absolute);
      } else if (entry.name.endsWith('.js') && !absolute.endsWith('pakistanTime.js')) {
        findOffendersInSource(fs.readFileSync(absolute, 'utf8'), path.relative(backendDir, absolute))
          .forEach((line) => offenders.push(line));
      }
    }
  }
  walk(path.join(backendDir, 'src'));
  return offenders;
}

describe('FR-79g: Pakistan time formatting', () => {
  test('FR-79g: fixed-parts Pakistan date and time fixtures match the owner format', () => {
    expect(PAKISTAN_TIME_ZONE).toBe('Asia/Karachi');
    const fixtures = [
      ['2026-11-26T10:45:00Z', '26 Nov 2026, 3:45 PM PKT'],
      ['2026-11-26T18:45:00Z', '26 Nov 2026, 11:45 PM PKT'],
      ['2026-11-26T19:30:00Z', '27 Nov 2026, 12:30 AM PKT'],
      ['2026-11-05T07:00:00Z', '5 Nov 2026, 12:00 PM PKT'],
    ];
    fixtures.forEach(([instant, expected]) => {
      expect(formatPakistanDateTime(instant)).toBe(expected);
    });
    expect(formatPakistanDate('2026-11-26T10:45:00Z')).toBe('26 Nov 2026');
    expect(formatPakistanDate('2026-11-26')).toBe('26 Nov 2026');
  });

  test('FR-79g: output is identical in America/Los_Angeles, Pacific/Pago_Pago and UTC', () => {
    const previous = process.env.TZ;
    const output = [];
    for (const timezone of ['America/Los_Angeles', 'Pacific/Pago_Pago', 'UTC']) {
      process.env.TZ = timezone;
      output.push(formatPakistanDateTime('2026-11-26T10:45:00Z'));
    }
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
    expect(output).toEqual([
      '26 Nov 2026, 3:45 PM PKT',
      '26 Nov 2026, 3:45 PM PKT',
      '26 Nov 2026, 3:45 PM PKT',
    ]);
  });

  test('no human-visible string contains PST, UTC or GMT', () => {
    const text = `${formatPakistanDateTime('2026-11-26T10:45:00Z')} ${formatPakistanDate('2026-11-26')}`;
    expect(text).not.toMatch(/\b(?:PST|UTC|GMT)\b/);
  });

  test('FR-79g: formatter source uses the fixed en-US locale', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../src/lib/pakistanTime.js'), 'utf8');
    expect(source).toContain("Intl.DateTimeFormat('en-US'");
    expect(source).not.toContain("'en-PK'");
  });

  test('no other backend file formats dates directly', () => {
    const backendDir = path.resolve(__dirname, '../..');
    const offenders = findBackendDateFormattingOffenders(backendDir);
    const direct = fs.readFileSync(path.join(backendDir, 'src/modules/payout.service.js'), 'utf8');
    expect(direct).not.toContain('toISOString()');
    expect(offenders).toEqual([]);
  });

  test('FR-79g: source scanner fixtures use the real implementation', () => {
    expect(findOffendersInSource("date.toLocaleString('en-US', { timeZone: 'UTC' });", 'fixture')).toEqual(['fixture:1']);
    expect(findOffendersInSource("Number(x).toLocaleString('en-US',\n  { timeZone: 'UTC', hour: 'numeric' })", 'fixture')).toEqual(['fixture:1']);
    expect(findOffendersInSource("item.date.toLocaleString('en-US', { dateStyle: 'long' })", 'fixture')).toEqual(['fixture:1']);
    expect(findOffendersInSource('new Date().getHours()', 'fixture')).toEqual(['fixture:1']);
    expect(findOffendersInSource("Number(x).toLocaleString('en-PK', { maximumFractionDigits: 2 })", 'fixture')).toEqual([]);
    expect(findOffendersInSource('date.getUTCHours()', 'fixture')).toEqual([]);
  });

  test('payout release message uses PKT', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../src/modules/payout.service.js'), 'utf8');
    expect(source).toContain("formatPakistanDateTime");
  });
});
