import assert from 'node:assert/strict'
import test from 'node:test'
import { createDiscoveryCache } from './discoveryCache.js'

test('discovery cache returns a fresh value without another request', async () => {
  const cache = createDiscoveryCache()
  let requests = 0
  const load = () => { requests += 1; return Promise.resolve({ items: ['piece'] }) }

  assert.deepEqual(await cache.get('browse', load), { items: ['piece'] })
  assert.deepEqual(await cache.get('browse', load), { items: ['piece'] })
  assert.equal(requests, 1)
})

test('stale discovery data is returned while one quiet revalidation refreshes the cache', async () => {
  let time = 0
  const cache = createDiscoveryCache({ now: () => time, ttlMs: 60_000, onRevalidationError: () => {} })
  let requests = 0
  await cache.get('search', () => { requests += 1; return Promise.resolve('old') })
  time = 60_001
  let resolveRefresh

  assert.equal(await cache.get('search', () => {
    requests += 1
    return new Promise((resolve) => { resolveRefresh = resolve })
  }), 'old')
  assert.equal(requests, 2)
  resolveRefresh('fresh')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(await cache.get('search', () => { requests += 1; return Promise.resolve('unexpected') }), 'fresh')
  assert.equal(requests, 2)
})

test('clearing discovery cache prevents in-flight responses from repopulating it', async () => {
  let resolveRequest
  const cache = createDiscoveryCache()
  const pending = cache.get('browse', () => new Promise((resolve) => { resolveRequest = resolve }))
  await Promise.resolve()
  cache.clear()
  resolveRequest('stale session response')
  await pending
  assert.equal(cache.size, 0)
})
