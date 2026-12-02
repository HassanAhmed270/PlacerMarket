const path = require('node:path');
const { createLocalDiskStorage } = require('./localDiskStorage');
const { createFakeStorage } = require('./fakeStorage');
const { createS3Storage } = require('./s3Storage');

const METHODS = ['put', 'get', 'delete', 'exists', 'signedRead'];

function assertStorageAdapter(adapter) {
  if (!adapter || METHODS.some((name) => typeof adapter[name] !== 'function')) {
    throw new TypeError('Storage adapter must implement put/get/delete/exists/signedRead');
  }
  return adapter;
}

function createStorageAdapter({ env = process.env, root } = {}) {
  if (env.NODE_ENV === 'production' && env.DEV_FAKES === '1') throw new Error('DEV_FAKES is forbidden in production');
  if (env.MEDIA_STORAGE_ADAPTER === 's3') {
    for (const name of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
      if (typeof env[name] !== 'string' || !env[name].trim()) throw new Error(`${name} is required for S3 media storage`);
    }
    return assertStorageAdapter(createS3Storage({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION || 'auto',
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      forcePathStyle: env.S3_FORCE_PATH_STYLE !== 'false',
    }));
  }
  if (env.MEDIA_STORAGE_ADAPTER === 'fake') {
    if (env.NODE_ENV === 'production' || (env.DEV_FAKES !== '1' && env.ALLOW_FAKE_ADAPTERS !== 'true')) {
      throw new Error('Fake media storage requires explicit non-production opt-in.');
    }
    return assertStorageAdapter(createFakeStorage());
  }
  if (env.MEDIA_STORAGE_ADAPTER && env.MEDIA_STORAGE_ADAPTER !== 'local-disk') {
    throw new Error('MEDIA_STORAGE_ADAPTER must be local-disk or an explicitly enabled fake.');
  }
  const webRoot = path.resolve(__dirname, '../../../public');
  const selectedRoot = path.resolve(root || env.MEDIA_STORAGE_ROOT || path.resolve(process.cwd(), '..', 'private-media'));
  if (selectedRoot === webRoot || selectedRoot.startsWith(`${webRoot}${path.sep}`)) {
    throw new Error('MEDIA_STORAGE_ROOT must be outside the public web root');
  }
  return assertStorageAdapter(createLocalDiskStorage({ root: selectedRoot }));
}

module.exports = { createStorageAdapter, assertStorageAdapter };
