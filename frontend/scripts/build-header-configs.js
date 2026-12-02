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
let policy = sourcePolicy;
if (fromEnv) {
  try {
    policy = {
      ...sourcePolicy,
      csp: sourcePolicy.csp
        .replaceAll('__API_ORIGIN__', parseOrigin(process.env.API_ORIGIN, 'API_ORIGIN'))
        .replaceAll('__STORAGE_ORIGIN__', parseOrigin(process.env.STORAGE_ORIGIN, 'STORAGE_ORIGIN')),
    };
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

const headers = Object.entries(policy)
  .filter(([name]) => name !== 'csp')
  .map(([name, value]) => ({ key: name, value }));
headers.unshift({ key: 'Content-Security-Policy', value: policy.csp });

const vercel = [
  {
    source: '/(.*)',
    headers,
  },
];

const nginx = headers
  .map(({ key, value }) => `add_header ${key} "${value.replace(/"/g, '\\"')}" always;`)
  .join('\n');

const requiresRealOrigins = process.argv.includes('--require-real-origins');
const unresolved = requiresRealOrigins
  ? Object.entries(policy)
    .filter(([, value]) => typeof value === 'string')
    .flatMap(([name, value]) => /__[A-Za-z0-9_]+__/.test(value) ? [name] : [])
  : [];

const outputHasUnresolved = Object.values(policy)
  .some((value) => typeof value === 'string' && /__[A-Za-z0-9_]+__/.test(value));

if (unresolved.length) {
  console.error(`Unresolved header origin placeholders: ${unresolved.join(', ')}`);
  process.exitCode = 1;
} else if (fromEnv && outputHasUnresolved) {
  console.error('Header output contains unresolved placeholders.');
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
