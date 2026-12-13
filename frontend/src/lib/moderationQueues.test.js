import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModerationQueues } from './moderationQueues.js'

const successfulQueue = (items) => async () => items

test('FR-19: disabled revision queue does not block the listing queue', async () => {
  const result = await loadModerationQueues({
    getListings: successfulQueue([{ id: 'listing-1' }]),
    getRevisions: async () => {
      throw Object.assign(new Error('The API request failed with status 400.'), {
        status: 400,
        payload: { error: 'Listing revisions are DISABLED BY THE PRODUCTION FEATURE FLAG' },
      })
    },
  })

  assert.deepEqual(result.listings.items, [{ id: 'listing-1' }])
  assert.equal(result.listings.error, '')
  assert.deepEqual(result.revisions, { items: [], error: '', unavailable: true })
})

test('FR-19: other revision errors stay in the revision queue state only', async () => {
  const result = await loadModerationQueues({
    getListings: successfulQueue([{ id: 'listing-1' }]),
    getRevisions: async () => { throw Object.assign(new Error('Revision service unavailable'), { status: 503 }) },
  })

  assert.deepEqual(result.listings.items, [{ id: 'listing-1' }])
  assert.equal(result.listings.error, '')
  assert.equal(result.revisions.error, 'Revision service unavailable')
  assert.equal(result.revisions.unavailable, false)
})

test('FR-19: listing queue failures do not block revision queue results', async () => {
  const result = await loadModerationQueues({
    getListings: async () => { throw Object.assign(new Error('Listing queue unavailable'), { status: 503 }) },
    getRevisions: successfulQueue([{ id: 'revision-1' }]),
  })

  assert.equal(result.listings.error, 'Listing queue unavailable')
  assert.deepEqual(result.revisions.items, [{ id: 'revision-1' }])
  assert.equal(result.revisions.error, '')
})

test('FR-19: all moderation queues load independently when successful', async () => {
  const result = await loadModerationQueues({
    getListings: successfulQueue([{ id: 'listing-1' }]),
    getRevisions: successfulQueue([{ id: 'revision-1' }]),
    getAttributes: successfulQueue([{ id: 'attribute-1' }]),
  })

  assert.deepEqual(result, {
    listings: { items: [{ id: 'listing-1' }], error: '', unavailable: false },
    revisions: { items: [{ id: 'revision-1' }], error: '', unavailable: false },
    attributes: { items: [{ id: 'attribute-1' }], error: '', unavailable: false },
  })
})

test('FR-19: known unavailable revision queue is not requested again', async () => {
  let revisionRequests = 0
  const firstResult = await loadModerationQueues({
    getListings: successfulQueue([]),
    getRevisions: async () => {
      revisionRequests += 1
      throw Object.assign(new Error('Listing revisions are disabled by the production feature flag'), {
        status: 400,
        payload: { error: 'Listing revisions are disabled by the production feature flag' },
      })
    },
    queues: ['listings', 'revisions'],
  })
  const result = await loadModerationQueues({
    getListings: successfulQueue([]),
    getRevisions: async () => { revisionRequests += 1; return [] },
    queues: ['listings', 'revisions'],
    revisionsUnavailable: firstResult.revisions.unavailable,
  })

  assert.equal(revisionRequests, 1)
  assert.equal(result.revisions.unavailable, true)
})

test('FR-19: attribute queue errors remain independent and retryable', async () => {
  const result = await loadModerationQueues({
    getListings: successfulQueue([{ id: 'listing-1' }]),
    getRevisions: successfulQueue([{ id: 'revision-1' }]),
    getAttributes: async () => { throw new Error('Attribute queue unavailable') },
  })

  assert.equal(result.attributes.error, 'Attribute queue unavailable')
  assert.deepEqual(result.listings.items, [{ id: 'listing-1' }])
  assert.deepEqual(result.revisions.items, [{ id: 'revision-1' }])
})
