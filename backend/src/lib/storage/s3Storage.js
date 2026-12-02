const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const VALID_KEY = /^[a-f0-9]{2}\/[a-f0-9]{64}(?:\/[a-z]+)?$/i;

function assertObjectKey(key) {
  if (typeof key !== 'string' || !VALID_KEY.test(key)) throw new Error('Invalid storage key');
  if (key.includes('..') || key.includes('\\') || key.includes('//')) throw new Error('Invalid storage key');
  return key;
}

function createS3Storage({
  endpoint,
  region = 'auto',
  bucket,
  accessKeyId,
  secretAccessKey,
  forcePathStyle = true,
  client,
  presigner = getSignedUrl,
} = {}) {
  if (typeof bucket !== 'string' || !bucket.trim()) throw new Error('S3_BUCKET is required');
  if (typeof endpoint !== 'string' || !/^https?:\/\//i.test(endpoint)) throw new Error('S3_ENDPOINT is required');
  if (typeof accessKeyId !== 'string' || !accessKeyId.trim()) throw new Error('S3_ACCESS_KEY_ID is required');
  if (typeof secretAccessKey !== 'string' || !secretAccessKey.trim()) throw new Error('S3_SECRET_ACCESS_KEY is required');
  const s3 = client || new S3Client({
    endpoint,
    region,
    forcePathStyle: Boolean(forcePathStyle),
    credentials: { accessKeyId, secretAccessKey },
  });

  return Object.freeze({
    async put(buffer, { key, contentType = 'application/octet-stream' } = {}) {
      if (!Buffer.isBuffer(buffer)) throw new TypeError('Storage accepts a Buffer');
      assertObjectKey(key);
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: contentType }));
      return { key, contentType };
    },
    async get(key) {
      assertObjectKey(key);
      const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      const chunks = [];
      for await (const chunk of result.Body) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks);
    },
    async delete(key) {
      assertObjectKey(key);
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    async exists(key) {
      assertObjectKey(key);
      try {
        await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
      } catch (error) {
        if (error?.$metadata?.httpStatusCode === 404 || error?.name === 'NotFound') return false;
        throw error;
      }
    },
    async signedRead(key, { expiresInSeconds = 300 } = {}) {
      assertObjectKey(key);
      const ttl = Math.min(Math.max(Number(expiresInSeconds), 1), 300);
      return presigner(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: ttl });
    },
  });
}

module.exports = { createS3Storage, assertObjectKey };
