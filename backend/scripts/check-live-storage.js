const { randomBytes } = require('node:crypto');
const { createStorageAdapter } = require('../src/lib/storage');

async function step(name, action) {
  try {
    await action();
    console.log(`PASS ${name}`);
  } catch {
    console.log(`FAIL ${name}`);
  }
}

async function main() {
  const storage = createStorageAdapter();
  const key = `${randomBytes(1).toString('hex')}/${randomBytes(32).toString('hex')}/original`;
  await step('put', () => storage.put(Buffer.from('poshaak-live-storage-check'), { key, contentType: 'text/plain' }));
  await step('exists', async () => { if (!await storage.exists(key)) throw new Error('missing'); });
  await step('signedRead-fetch', async () => {
    const url = await storage.signedRead(key, { expiresInSeconds: 300 });
    const response = await fetch(url);
    if (!response.ok) throw new Error('fetch failed');
  });
  await step('delete', () => storage.delete(key));
}

main();
