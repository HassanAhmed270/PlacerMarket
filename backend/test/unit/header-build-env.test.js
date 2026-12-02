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
  return root;
}

describe('FR-79h: Vercel header origins come from validated build environment', () => {
  test('rejects empty, HTTP, path, and credential-bearing origins without echoing values', () => {
    const root = createGeneratorCopy();
    try {
      for (const badOrigin of [
        '',
        'http://api.example.test',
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

  test('substitutes both origins and leaves no placeholder in generated headers', () => {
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
      const vercel = fs.readFileSync(path.join(root, 'vercel.json'), 'utf8');
      const nginx = fs.readFileSync(path.join(root, 'deploy/nginx-security-headers.conf.example'), 'utf8');
      expect(vercel).toContain('https://api.example.test:8443');
      expect(vercel).toContain('https://media.example.test');
      expect(vercel).not.toMatch(/__[A-Za-z0-9_]+__/);
      expect(nginx).not.toMatch(/__[A-Za-z0-9_]+__/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
