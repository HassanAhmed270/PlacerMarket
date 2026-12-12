import test from 'node:test'
import assert from 'node:assert/strict'
import { createSingleFlight, formatSellerPrice, sellerStatusLabel, summarizeSellerListings } from './sellerDashboard.js'

test('FR-08: seller dashboard maps listing statuses and counts next steps', () => {
  const listings = [
    { status: 'draft' },
    { status: 'pending_review' },
    { status: 'published' },
    { status: 'sold' },
  ]
  assert.deepEqual(summarizeSellerListings(listings), { draft: 1, pending: 1, live: 1, sold: 1 })
  assert.equal(sellerStatusLabel('pending_review'), 'Pending review')
  assert.equal(sellerStatusLabel('rejected'), 'Changes requested')
  assert.equal(formatSellerPrice(4000), 'PKR 4,000')
})

test('FR-08: concurrent listing form submits share one in-flight request', async () => {
  const submitOnce = createSingleFlight()
  let calls = 0
  let release
  const request = () => {
    calls += 1
    return new Promise((resolve) => { release = resolve })
  }
  const first = submitOnce(request)
  const second = submitOnce(request)
  await Promise.resolve()
  assert.equal(calls, 1)
  release()
  await Promise.all([first, second])
})
