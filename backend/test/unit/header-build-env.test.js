const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const repositoryDir = path.resolve(__dirname, '../../..');

function createGeneratorCopy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'poshaak-header-build-'));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(path.join(root, 'deploy'));
  fs.copyFileSync(path.join(repositoryDir, 'frontend/scripts/build-header-configs.js'), path.join(root, 'scripts/build-header-configs.js'));
  fs.copyFileSync(path.join(repositoryDir, 'frontend/security-headers.json'), path.join(root, 'security-headers.json'));
  fs.copyFileSync(path.join(repositoryDir, 'frontend/vercel.template.json'), path.join(root, 'vercel.template.json'));
  return root;
}

describe('FR-79h: Vercel header origins come from validated build environment', () => {
  test('rejects empty, HTTP, path, and credential-bearing origins without echoing values', () => {
    const root = createGeneratorCopy();
    try {
      for (const badOrigin of [
        '',
        'http://api.example.test',
        'https://api.example.test/',
        'https://api.example.test/path',
        'https://api.example.test?',
        'https://api.example.test#',
        'https://user:pass@api.example.test',
        'https://@api.example.test',
      ]) {
        let failure;
        try {
          execFileSync(process.execPath, [path.join(root, 'scripts/build-header-configs.js'), '--from-env'], {
            stdio: 'pipe',
            env: { ...process.env, API_ORIGIN: badOrigin, STORAGE_ORIGIN: 'https://storage.example.test' },
          });
        } catch (error) {
          failure = error;
        }
        expect(failure).toBeDefined();
        expect(failure.status).not.toBe(0);
        const stderr = failure.stderr.toString();
        expect(stderr).toContain('API_ORIGIN must be a bare HTTPS origin.');
        expect(stderr).not.toContain('pass');
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('accepts explicit origin flags and writes concrete Vercel and nginx configs', () => {
    const root = createGeneratorCopy();
    try {
      execFileSync(process.execPath, [
        path.join(root, 'scripts/build-header-configs.js'),
        '--api-origin', 'https://api.example.test',
        '--storage-origin', 'https://media.example.test',
        '--require-real-origins',
      ], { stdio: 'pipe' });
      const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
      const nginx = fs.readFileSync(path.join(root, 'deploy/nginx-security-headers.conf.example'), 'utf8');
      const csp = vercel.headers[0].headers.find(({ key }) => key === 'Content-Security-Policy').value;
      expect(vercel.rewrites[0].destination).toBe('https://api.example.test/api/:path*');
      expect(csp.match(/https:\/\/media\.example\.test/g)).toHaveLength(1);
      expect(nginx).toContain('# Vercel API rewrite origin: https://api.example.test');
      expect(nginx).toContain('https://media.example.test');
      expect(JSON.stringify(vercel)).not.toMatch(/__[A-Za-z0-9_]+__/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('substitutes API origin in rewrite and storage origin in CSP without leftovers', () => {
    const root = createGeneratorCopy();
    try {
      execFileSync(process.execPath, [path.join(root, 'scripts/build-header-configs.js'), '--from-env'], {
        stdio: 'pipe',
        env: {
          ...process.env,
          API_ORIGIN: 'https://api.example.test:8443',
          STORAGE_ORIGIN: 'https://media.example.test',
        },
      });
      const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
      const nginx = fs.readFileSync(path.join(root, 'deploy/nginx-security-headers.conf.example'), 'utf8');
      expect(vercel.rewrites[0].destination).toBe('https://api.example.test:8443/api/:path*');
      expect(vercel.headers[0].headers.find(({ key }) => key === 'Content-Security-Policy').value)
        .toContain("connect-src 'self'");
      expect(vercel.headers[0].headers.find(({ key }) => key === 'Content-Security-Policy').value)
        .not.toContain('https://api.example.test:8443');
      expect(vercel.headers[0].headers.find(({ key }) => key === 'Content-Security-Policy').value)
        .toContain('https://media.example.test');
      expect(JSON.stringify(vercel)).not.toMatch(/__[A-Za-z0-9_]+__/);
      expect(nginx).not.toMatch(/__[A-Za-z0-9_]+__/);
      expect(nginx).toContain('# Vercel API rewrite origin: https://api.example.test:8443');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
