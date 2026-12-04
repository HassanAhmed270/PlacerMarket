function createCdnPurger() {
  return Object.freeze({
    kind: 'live',
    provider: 'none',
    async purge(paths) {
      if (!Array.isArray(paths) || paths.some((path) => typeof path !== 'string' || !path.startsWith('/'))) {
        throw new TypeError('CDN purge paths must be absolute URL paths.');
      }
      return { purged: 0, skipped: paths.length, reason: 'no-cdn' };
    },
  });
}

module.exports = { createCdnPurger };
