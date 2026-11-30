const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

function runGuard(env) {
  const guardUrl = pathToFileURL(path.resolve(__dirname, '../../loadtests/guard.js')).href;
  const script = `
    const { resolveTarget } = await import(${JSON.stringify(guardUrl)});
    try {
      process.stdout.write(JSON.stringify({ ok: true, value: resolveTarget(${JSON.stringify(env)}) }));
    } catch (error) {
      process.stdout.write(JSON.stringify({ ok: false, message: error.message }));
    }
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: path.resolve(__dirname, '../..'),
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(result.stderr || 'guard subprocess failed');
  return JSON.parse(result.stdout);
}

describe('FR-80: k6 staging guard', () => {
  test('FR-80: load tests refuse to run without STAGING_BASE_URL', () => {
    expect(runGuard({}).ok).toBe(false);
    expect(runGuard({}).message).toMatch(/STAGING_BASE_URL/);
  });

  test('FR-80: load tests refuse a production-looking host', () => {
    expect(runGuard({ STAGING_BASE_URL: 'https://poshaak.com' }).ok).toBe(false);
  });

  test('FR-80: load tests accept localhost and staging hosts', () => {
    expect(runGuard({ STAGING_BASE_URL: 'http://localhost:3000' }).value).toBe('http://localhost:3000');
    expect(runGuard({ STAGING_BASE_URL: 'https://staging.poshaak.test' }).value).toBe('https://staging.poshaak.test');
  });

  test('FR-80: LOAD_TEST_ALLOW_HOST must match the host exactly', () => {
    expect(runGuard({
      STAGING_BASE_URL: 'https://load.poshaak.example',
      LOAD_TEST_ALLOW_HOST: 'load.poshaak.example',
    }).value).toBe('https://load.poshaak.example');
    expect(runGuard({
      STAGING_BASE_URL: 'https://load.poshaak.example',
      LOAD_TEST_ALLOW_HOST: 'poshaak.example',
    }).ok).toBe(false);
  });

  test('FR-80: load test scripts are GET-only, unauthenticated and avoid admin and payment paths', () => {
    const dir = path.resolve(__dirname, '../../loadtests');
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.js') || name === 'guard.js') continue;
      const source = fs.readFileSync(path.join(dir, name), 'utf8');
      expect(source).not.toMatch(/http\.(?:post|put|patch|del)\s*\(/i);
      expect(source).not.toMatch(/\b(?:Authorization|Cookie)\b/i);
      expect(source).not.toMatch(/\/api\/admin\b|(?:\/api\/)?(?:payments|payment|webhooks)\b/i);
    }
  });
});
