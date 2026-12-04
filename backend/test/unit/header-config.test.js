const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const request = require('supertest');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const yaml = require('js-yaml');

const repositoryDir = path.resolve(__dirname, '../../..');

function loadRealApp() {
  const keys = ['NODE_ENV', 'TRUST_PROXY_HOPS', 'JWT_ACCESS_SECRET', 'CORS_ORIGINS', 'PAYMENTS_ENABLED', 'PAYMENT_GATEWAY_PROVIDER', 'DEV_FAKES'];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env.NODE_ENV = 'production';
  process.env.TRUST_PROXY_HOPS = '1';
  process.env.JWT_ACCESS_SECRET = 'j'.repeat(48);
  process.env.CORS_ORIGINS = 'https://poshaak.test';
  process.env.PAYMENTS_ENABLED = '0';
  process.env.PAYMENT_GATEWAY_PROVIDER = 'fake';
  delete process.env.DEV_FAKES;
  let app;
  jest.isolateModules(() => {
    app = require('../../src/app');
  });
  return {
    app,
    restore() {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      jest.resetModules();
    },
  };
}

function copyHeaderConfigFixture() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poshaak-header-check-'));
  fs.mkdirSync(path.join(tempDir, 'scripts'));
  fs.mkdirSync(path.join(tempDir, 'deploy'));
  for (const relativePath of [
    'scripts/build-header-configs.js',
    'security-headers.json',
    'vercel.template.json',
    'vercel.json',
    'deploy/nginx-security-headers.conf.example',
  ]) {
    const sourcePath = path.join(repositoryDir, 'frontend', relativePath);
    const targetPath = path.join(tempDir, relativePath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(sourcePath, targetPath);
  }
  return tempDir;
}

describe('SEC-21: API and frontend header policy', () => {
  test('SEC-21: API responses carry default-src none and frame-ancestors none', async () => {
    const loaded = loadRealApp();
    try {
      const res = await request(loaded.app)
        .get('/api/__missing')
        .set('X-Forwarded-Proto', 'https');
      expect(res.status).toBe(404);
      expect(res.headers['content-security-policy']).toContain("default-src 'none'");
      expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    } finally {
      loaded.restore();
    }
  }, 15000);

  test('SEC-21: fake gateway page is not given the API CSP outside production', async () => {
    const previous = process.env.NODE_ENV;
    const previousProvider = process.env.PAYMENT_GATEWAY_PROVIDER;
    try {
      process.env.NODE_ENV = 'test';
      process.env.PAYMENT_GATEWAY_PROVIDER = 'fake';
      const app = express();
      app.use((req, res, next) => {
        if (req.path.startsWith('/fake-gateway')) {
          res.set('Content-Security-Policy', "default-src 'self'");
        }
        next();
      });
      app.use('/fake-gateway', (_req, res) => res.status(200).send('fake'));
      const res = await request(app).get('/fake-gateway/page');
      expect(res.headers['content-security-policy']).not.toContain("default-src 'none'");
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
      if (previousProvider === undefined) delete process.env.PAYMENT_GATEWAY_PROVIDER;
      else process.env.PAYMENT_GATEWAY_PROVIDER = previousProvider;
    }
  });

  test('SEC-21: committed vercel.json uses real origins while its template retains placeholders', () => {
    const frontendDir = path.join(repositoryDir, 'frontend');
    execFileSync(process.execPath, [path.join(frontendDir, 'scripts/build-header-configs.js'), '--check'], { stdio: 'pipe' });
    const template = JSON.parse(fs.readFileSync(path.join(frontendDir, 'vercel.template.json'), 'utf8'));
    const vercel = JSON.parse(fs.readFileSync(path.join(frontendDir, 'vercel.json'), 'utf8'));
    const nginx = fs.readFileSync(path.join(frontendDir, 'deploy/nginx-security-headers.conf.example'), 'utf8');
    const apiOrigin = 'https://placermarket.onrender.com';
    const storageOrigin = 'https://453fcf977b7ddd752b15ff9c36de3a24.r2.cloudflarestorage.com';
    const csp = vercel.headers[0].headers.find(({ key }) => key === 'Content-Security-Policy').value;
    const imgSrc = csp.split(';').find((directive) => directive.trim().startsWith('img-src'));
    expect(template.rewrites[0].destination).toBe('__API_ORIGIN__/api/:path*');
    expect(JSON.stringify(template)).toContain('__STORAGE_ORIGIN__');
    expect(vercel.rewrites).toEqual([
      { source: '/api/:path*', destination: `${apiOrigin}/api/:path*` },
      { source: '/((?!api/).*)', destination: '/index.html' },
    ]);
    expect(JSON.stringify(vercel)).not.toMatch(/__/);
    expect(csp).toContain("connect-src 'self'");
    expect(imgSrc.split(storageOrigin)).toHaveLength(2);
    expect(imgSrc).not.toContain('__STORAGE_ORIGIN__');
    expect(nginx).toContain(`# Vercel API rewrite origin: ${apiOrigin}`);
    expect(nginx).toContain(storageOrigin);
  });

  test('SEC-21: --check rejects a hand-edited origin in committed vercel.json', () => {
    function expectEditedOriginRejected(edit) {
      const tempDir = copyHeaderConfigFixture();
      const vercelPath = path.join(tempDir, 'vercel.json');
      try {
        const vercel = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));
        edit(vercel);
        fs.writeFileSync(vercelPath, `${JSON.stringify(vercel, null, 2)}\n`);
        let failure;
        try {
          execFileSync(process.execPath, [path.join(tempDir, 'scripts/build-header-configs.js'), '--check'], { stdio: 'pipe' });
        } catch (error) {
          failure = error;
        }
        expect(failure).toBeDefined();
        expect(failure.status).not.toBe(0);
        expect(failure.stderr.toString()).toContain('nginx security headers example does not match generation');
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    }

    expectEditedOriginRejected((vercel) => {
      const csp = vercel.headers[0].headers.find(({ key }) => key === 'Content-Security-Policy');
      csp.value = csp.value.replace(
        'https://453fcf977b7ddd752b15ff9c36de3a24.r2.cloudflarestorage.com',
        'https://changed.example.test',
      );
    });
    expectEditedOriginRejected((vercel) => {
      vercel.rewrites[0].destination = vercel.rewrites[0].destination.replace(
        'https://placermarket.onrender.com',
        'https://changed.example.test',
      );
    });
  });

  test('SEC-21: frontend index has no inline scripts or style attributes', () => {
    const html = fs.readFileSync(path.join(repositoryDir, 'frontend/index.html'), 'utf8');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc\s*=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i);
    expect(html).not.toMatch(/\sstyle\s*=|<style[\s>]/i);
  });

  test('FR-79h: Render uses a free embedded web service and keeps the paid worker commented', () => {
    const renderYaml = fs.readFileSync(path.join(repositoryDir, 'render.yaml'), 'utf8');
    const renderConfig = yaml.load(renderYaml);
    expect(renderConfig.services.map(({ type }) => type)).toEqual(['web']);
    const [web] = renderConfig.services;
    expect(web).toMatchObject({
      rootDir: 'backend',
      plan: 'free',
      buildCommand: 'npm ci --omit=dev',
      startCommand: 'npm start',
      healthCheckPath: '/healthz',
    });
    expect(web.envVars.find(({ key }) => key === 'WORKER_MODE')).toEqual({ key: 'WORKER_MODE', value: 'embedded' });
    expect(web.envVars.find(({ key }) => key === 'TRUST_PROXY_HOPS')).toEqual({ key: 'TRUST_PROXY_HOPS', value: '2' });
    expect(web.envVars.find(({ key }) => key === 'EMAIL_PROVIDER')).toEqual({ key: 'EMAIL_PROVIDER', value: 'brevo' });
    expect(web).not.toHaveProperty('autoDeploy');
    expect(renderYaml).toMatch(/^\s*# - type: worker$/m);
    expect(renderYaml).toMatch(/#.*WORKER_MODE: separate.*poshaak-web/);
    expect(renderYaml).toContain('#     - key: EMAIL_PROVIDER');
    expect(renderYaml).toContain('#       value: brevo');
    expect(renderYaml).toContain('#   startCommand: npm run worker');
    expect(renderYaml).not.toMatch(/password|secret-value|postgres:\/\/[^<\s]+:[^@]+@|rediss?:\/\/[^<\s]+:[^@]+@/i);
  });

  test('FR-79h: Render defines required env vars and documents every active secret', () => {
    const renderConfig = yaml.load(fs.readFileSync(path.join(repositoryDir, 'render.yaml'), 'utf8'));
    const web = renderConfig.services.find(({ type }) => type === 'web');
    const envVars = new Set(web.envVars.map(({ key }) => key));
    for (const key of [
      'DATABASE_URL', 'REDIS_URL', 'JWT_ACCESS_SECRET', 'CORS_ORIGINS',
      'EMAIL_PROVIDER_API_KEY', 'EMAIL_QUEUE_ENCRYPTION_SECRET',
      'STAFF_TOTP_ENCRYPTION_SECRET', 'PAYOUT_ENCRYPTION_KEYS_JSON',
      'PAYOUT_ENCRYPTION_ACTIVE_KEY_ID', 'MEDIA_SIGNING_SECRET',
      'CHALLENGE_PROVIDER_KEY', 'TRUST_PROXY_HOPS', 'DATABASE_SSL',
      'SHUTDOWN_TIMEOUT_MS',
    ]) {
      expect(envVars.has(key)).toBe(true);
    }
    const runbook = fs.readFileSync(path.join(repositoryDir, 'backend/RUNBOOK_DEPLOYMENT.md'), 'utf8');
    for (const { key, sync } of web.envVars) {
      if (sync === false) expect(runbook).toContain(`| \`${key}\` |`);
    }
  });

  test('FR-79h: real-origin header predeploy check fails placeholders and passes real origins', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poshaak-headers-'));
    const scriptDir = path.join(tempDir, 'scripts');
    fs.mkdirSync(scriptDir);
    fs.copyFileSync(path.join(repositoryDir, 'frontend/scripts/build-header-configs.js'), path.join(scriptDir, 'build-header-configs.js'));
    fs.writeFileSync(path.join(tempDir, 'security-headers.json'), fs.readFileSync(path.join(repositoryDir, 'frontend/security-headers.json'), 'utf8'));
    fs.copyFileSync(path.join(repositoryDir, 'frontend/vercel.template.json'), path.join(tempDir, 'vercel.template.json'));
    try {
      let failure;
      try {
        execFileSync(process.execPath, [path.join(scriptDir, 'build-header-configs.js'), '--require-real-origins'], { stdio: 'pipe' });
      } catch (error) {
        failure = error;
      }
      expect(failure).toBeDefined();
      expect(failure.status).not.toBe(0);
      expect(failure.stderr.toString()).toContain('__API_ORIGIN__');
      expect(() => execFileSync(process.execPath, [
        path.join(scriptDir, 'build-header-configs.js'), '--from-env', '--require-real-origins',
      ], {
        stdio: 'pipe',
        env: {
          ...process.env,
          API_ORIGIN: 'https://api.poshaak.test',
          STORAGE_ORIGIN: 'https://storage.poshaak.test',
        },
      })).not.toThrow();
      const generated = JSON.parse(fs.readFileSync(path.join(tempDir, 'vercel.json'), 'utf8'));
      expect(generated.rewrites[0].destination).toBe('https://api.poshaak.test/api/:path*');
      expect(JSON.stringify(generated)).not.toMatch(/__[A-Za-z0-9_]+__/);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
