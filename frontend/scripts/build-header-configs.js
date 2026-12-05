import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const templatePath = path.join(frontendDir, 'vercel.template.json');
const sourcePolicy = JSON.parse(fs.readFileSync(path.join(frontendDir, 'security-headers.json'), 'utf8'));
const vercelTemplate = JSON.parse(fs.readFileSync(templatePath, 'utf8'));
const apiPlaceholder = '__API_ORIGIN__';
const storagePlaceholder = '__STORAGE_ORIGIN__';

function parseOrigin(value, name) {
  if (typeof value !== 'string' || value.trim() !== value || !value || value.endsWith('/')) {
    throw new Error(`${name} must be a bare HTTPS origin.`);
  }
  if (!/^https:\/\/[^/?#@]+$/i.test(value)) {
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

function createTemplate(policy) {
  const headers = Object.entries(policy)
    .filter(([name]) => name !== 'csp')
    .map(([name, value]) => ({ key: name, value }));
  headers.unshift({ key: 'Content-Security-Policy', value: policy.csp });

  return {
    rewrites: [
      { source: '/api/:path*', destination: `${apiPlaceholder}/api/:path*` },
      { source: '/((?!api/).*)', destination: '/index.html' },
    ],
    headers: [{ source: '/(.*)', headers }],
  };
}

function serialized(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function comparableText(value) {
  return value.replace(/\r\n/g, '\n').trim();
}

function generatedFor(apiOrigin, storageOrigin) {
  const vercel = JSON.parse(JSON.stringify(vercelTemplate)
    .replaceAll(apiPlaceholder, apiOrigin)
    .replaceAll(storagePlaceholder, storageOrigin));
  const policy = {
    ...sourcePolicy,
    csp: sourcePolicy.csp.replaceAll(storagePlaceholder, storageOrigin),
  };
  const headers = Object.entries(policy)
    .filter(([name]) => name !== 'csp')
    .map(([name, value]) => ({ key: name, value }));
  headers.unshift({ key: 'Content-Security-Policy', value: policy.csp });
  const nginxHeaders = headers
    .map(({ key, value }) => `add_header ${key} "${value.replace(/"/g, '\\"')}" always;`)
    .join('\n');
  const nginx = `${apiOrigin === apiPlaceholder ? '' : `# Vercel API rewrite origin: ${apiOrigin}\n`}${nginxHeaders}`;
  return { vercel, nginx };
}

function extractOrigins(vercel) {
  const apiRewrite = vercel.rewrites?.[0];
  const apiSuffix = '/api/:path*';
  if (apiRewrite?.source !== '/api/:path*' ||
      typeof apiRewrite.destination !== 'string' ||
      !apiRewrite.destination.endsWith(apiSuffix)) {
    throw new Error('vercel.json must begin with the /api/:path* rewrite.');
  }
  const apiOrigin = parseOrigin(apiRewrite.destination.slice(0, -apiSuffix.length), 'API_ORIGIN');
  const csp = vercel.headers?.find(({ source }) => source === '/(.*)')?.headers
    ?.find(({ key }) => key === 'Content-Security-Policy')?.value;
  const storageMatch = typeof csp === 'string'
    ? csp.match(/(?:^|;\s*)img-src\s+'self'\s+data:\s+([^;\s]+)/)
    : null;
  if (!storageMatch) throw new Error('vercel.json must define an img-src storage origin.');
  return { apiOrigin, storageOrigin: parseOrigin(storageMatch[1], 'STORAGE_ORIGIN') };
}

function checkFiles() {
  const errors = [];
  const templateExpected = createTemplate(sourcePolicy);
  if (comparableText(fs.readFileSync(templatePath, 'utf8')) !== comparableText(serialized(templateExpected))) {
    errors.push('vercel.template.json does not match the placeholder template generated from security-headers.json.');
  }

  const vercelPath = path.join(frontendDir, 'vercel.json');
  const nginxPath = path.join(frontendDir, 'deploy', 'nginx-security-headers.conf.example');
  try {
    const vercel = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));
    const origins = extractOrigins(vercel);
    const expected = generatedFor(origins.apiOrigin, origins.storageOrigin);
    if (comparableText(fs.readFileSync(vercelPath, 'utf8')) !== comparableText(serialized(expected.vercel))) {
      errors.push('vercel.json does not match its template-generated configuration.');
    }
    if (comparableText(fs.readFileSync(nginxPath, 'utf8')) !== comparableText(expected.nginx)) {
      errors.push('nginx security headers example does not match generation for vercel.json origins.');
    }
  } catch (error) {
    errors.push(error.message);
  }

  if (errors.length) {
    for (const error of errors) console.error(`Header config check failed: ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log('Header config check passed.');
}

function optionValue(args, option) {
  const index = args.indexOf(option);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${option} requires an origin.`);
  return value;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--check')) {
    checkFiles();
    return;
  }

  let apiOrigin = apiPlaceholder;
  let storageOrigin = storagePlaceholder;
  try {
    const apiArgument = optionValue(args, '--api-origin');
    const storageArgument = optionValue(args, '--storage-origin');
    if (args.includes('--from-env') && (apiArgument !== undefined || storageArgument !== undefined)) {
      throw new Error('--from-env cannot be combined with --api-origin or --storage-origin.');
    }
    if ((apiArgument === undefined) !== (storageArgument === undefined)) {
      throw new Error('Both --api-origin and --storage-origin are required together.');
    }
    if (args.includes('--from-env')) {
      apiOrigin = parseOrigin(process.env.API_ORIGIN, 'API_ORIGIN');
      storageOrigin = parseOrigin(process.env.STORAGE_ORIGIN, 'STORAGE_ORIGIN');
    } else if (apiArgument !== undefined) {
      apiOrigin = parseOrigin(apiArgument, 'API_ORIGIN');
      storageOrigin = parseOrigin(storageArgument, 'STORAGE_ORIGIN');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  const output = generatedFor(apiOrigin, storageOrigin);
  const unresolved = [...new Set(
    [...JSON.stringify(output).matchAll(/__[A-Za-z0-9_]+__/g)].map(([placeholder]) => placeholder),
  )];
  if (args.includes('--require-real-origins') && unresolved.length) {
    console.error(`Unresolved deployment placeholders: ${unresolved.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  if (args.includes('--from-env') && unresolved.length) {
    console.error(`Generated deployment output contains unresolved placeholders: ${unresolved.join(', ')}`);
    process.exitCode = 1;
    return;
  }

  fs.mkdirSync(path.join(frontendDir, 'deploy'), { recursive: true });
  fs.writeFileSync(path.join(frontendDir, 'vercel.json'), serialized(output.vercel));
  fs.writeFileSync(path.join(frontendDir, 'deploy', 'nginx-security-headers.conf.example'), `${output.nginx}\n`);
}

main();
