const { createS3Storage, assertObjectKey } = require('../../src/lib/storage/s3Storage');
const { createStorageAdapter } = require('../../src/lib/storage');

describe('FR-79h: S3-compatible media storage', () => {
  test('put/get/exists/delete round trip and signed read expiry', async () => {
    const objects = new Map();
    const client = { send: jest.fn(async (command) => {
      const name = command.constructor.name;
      if (name === 'PutObjectCommand') objects.set(command.input.Key, Buffer.from(command.input.Body));
      if (name === 'GetObjectCommand') return { Body: (async function* () { yield objects.get(command.input.Key); })() };
      if (name === 'HeadObjectCommand') {
        if (!objects.has(command.input.Key)) throw { $metadata: { httpStatusCode: 404 } };
        return {};
      }
      if (name === 'DeleteObjectCommand') objects.delete(command.input.Key);
      return {};
    }) };
    const storage = createS3Storage({
      endpoint: 'https://s3.example.test',
      bucket: 'private-media',
      accessKeyId: 'test-access',
      secretAccessKey: 'test-secret',
      client,
      presigner: async (_client, command, options) => `https://s3.example.test/private-media/${command.input.Key}?X-Amz-Expires=${options.expiresIn}&X-Amz-Signature=test`,
    });
    const key = 'ab/' + 'c'.repeat(64) + '/original';
    await storage.put(Buffer.from('image'), { key, contentType: 'image/jpeg' });
    await expect(storage.get(key)).resolves.toEqual(Buffer.from('image'));
    await expect(storage.exists(key)).resolves.toBe(true);
    const url = await storage.signedRead(key, { expiresInSeconds: 60 });
    expect(url).toContain('X-Amz-Expires=60');
    expect(url).not.toContain('test-secret');
    await storage.delete(key);
    await expect(storage.exists(key)).resolves.toBe(false);
  });

  test('missing S3 config fails startup and path traversal key is rejected', () => {
    expect(() => createStorageAdapter({ env: { NODE_ENV: 'production', MEDIA_STORAGE_ADAPTER: 's3', S3_BUCKET: 'bucket' } }))
      .toThrow('S3_ENDPOINT');
    expect(() => assertObjectKey('../secret')).toThrow('Invalid storage key');
  });
});
