import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePolicy = JSON.parse(fs.readFileSync(path.join(frontendDir, 'security-headers.json'), 'utf8'));

function parseOrigin(value, name) {
  if (typeof value !== 'string' || value.trim() !== value || !value) {
    throw new Error(`${name} must be a bare HTTPS origin.`);
  }
  if (!/^https:\/\/[^/?#@]+\/?$/i.test(value)) {
    throw new Error(`${name} must be a bare HTTPS origin.`);
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a bare HTTPS origin.`);
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${name} must be a bare HTTPS origin.`);
  }
  return url.origin;
}

const fromEnv = process.argv.includes('--from-env');
let apiOrigin = '__API_ORIGIN__';
let storageOrigin = '__STORAGE_ORIGIN__';
let policy = sourcePolicy;
if (fromEnv) {
  try {
    apiOrigin = parseOrigin(process.env.API_ORIGIN, 'API_ORIGIN');
    storageOrigin = parseOrigin(process.env.STORAGE_ORIGIN, 'STORAGE_ORIGIN');
    policy = {
      ...sourcePolicy,
      csp: sourcePolicy.csp
        .replaceAll('__API_ORIGIN__', apiOrigin)
        .replaceAll('__STORAGE_ORIGIN__', storageOrigin),
    };
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

const headers = Object.entries(policy)
  .filter(([name]) => name !== 'csp')
  .map(([name, value]) => ({ key: name, value }));
headers.unshift({ key: 'Content-Security-Policy', value: policy.csp });

const vercel = {
  rewrites: [
    { source: '/api/:path*', destination: `${apiOrigin}/api/:path*` },
    { source: '/((?!api/).*)', destination: '/index.html' },
  ],
  headers: [{ source: '/(.*)', headers }],
};

const nginx = headers
  .map(({ key, value }) => `add_header ${key} "${value.replace(/"/g, '\\"')}" always;`)
  .join('\n');

const requiresRealOrigins = process.argv.includes('--require-real-origins');
const unresolved = [...new Set(
  [...JSON.stringify({ policy, vercel, nginx }).matchAll(/__[A-Za-z0-9_]+__/g)]
    .map(([placeholder]) => placeholder),
)];

if (requiresRealOrigins && unresolved.length) {
  console.error(`Unresolved deployment placeholders: ${unresolved.join(', ')}`);
  process.exitCode = 1;
} else if (fromEnv && unresolved.length) {
  console.error(`Generated deployment output contains unresolved placeholders: ${unresolved.join(', ')}`);
  process.exitCode = 1;
} else if (process.argv.includes('--check')) {
  const vercelPath = path.join(frontendDir, 'vercel.json');
  const nginxPath = path.join(frontendDir, 'deploy', 'nginx-security-headers.conf.example');
  if (fs.readFileSync(vercelPath, 'utf8').trim() !== `${JSON.stringify(vercel, null, 2)}\n`.trim()) process.exitCode = 1;
  if (fs.readFileSync(nginxPath, 'utf8').trim() !== nginx.trim()) process.exitCode = 1;
} else {
  fs.mkdirSync(path.join(frontendDir, 'deploy'), { recursive: true });
  fs.writeFileSync(path.join(frontendDir, 'vercel.json'), `${JSON.stringify(vercel, null, 2)}\n`);
  fs.writeFileSync(path.join(frontendDir, 'deploy', 'nginx-security-headers.conf.example'), `${nginx}\n`);
}
