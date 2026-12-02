const fs = require('node:fs');
const path = require('node:path');

async function main() {
  const baseUrl = process.argv[2];
  if (!baseUrl) {
    console.log('FAIL base-url');
    process.exitCode = 1;
    return;
  }
  const base = baseUrl.replace(/\/+$/, '');
  const checks = [
    ['healthz', async () => (await fetch(`${base}/healthz`)).status === 200],
    ['readyz', async () => (await fetch(`${base}/readyz`)).status === 200],
    ['public-listing', async () => {
      const response = await fetch(`${base}/api/discovery/filter?pageSize=1`);
      return response.status === 200;
    }],
  ];
  for (const [name, check] of checks) {
    try {
      console.log(`${await check() ? 'PASS' : 'FAIL'} ${name}`);
    } catch {
      console.log(`FAIL ${name}`);
    }
  }
  try {
    const policy = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../frontend/security-headers.json'), 'utf8'));
    const response = await fetch(`${base}/healthz`);
    const missing = Object.keys(policy).filter((key) => key !== 'csp' && !response.headers.get(key));
    if (response.headers.get('content-security-policy') !== policy.csp) missing.push('Content-Security-Policy');
    console.log(missing.length ? `FAIL security-headers ${missing.join(',')}` : 'PASS security-headers');
  } catch {
    console.log('FAIL security-headers');
  }
  if (base.startsWith('https://')) {
    const httpUrl = `http://${base.slice('https://'.length)}/healthz`;
    try {
      const response = await fetch(httpUrl);
      console.log(response.status === 400 || response.status === 301 || response.status === 308 ? 'PASS http-refused' : 'FAIL http-refused');
    } catch {
      console.log('PASS http-refused');
    }
  } else {
    console.log('FAIL http-refused');
  }
}

main();
