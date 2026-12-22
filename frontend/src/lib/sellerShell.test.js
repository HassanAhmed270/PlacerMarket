import test from 'node:test'
import assert from 'node:assert/strict'
import { filterSellerListings, sellerStatusFromParam, attentionListBuilder, maskPayoutLabel } from './sellerShell.js'
import { readFile } from 'node:fs/promises'

const listings = [
  { id: '1', status: 'draft' },
  { id: '2', status: 'pending_review' },
  { id: '3', status: 'published' },
  { id: '4', status: 'sold' },
  { id: '5', status: 'rejected' },
]

test('FR-08: seller listing status filter maps every status and unknown param', () => {
  assert.equal(filterSellerListings(listings, 'all').length, 5)
  assert.deepEqual(filterSellerListings(listings, 'draft').map((item) => item.id), ['1'])
  assert.deepEqual(filterSellerListings(listings, 'review').map((item) => item.id), ['2'])
  assert.deepEqual(filterSellerListings(listings, 'live').map((item) => item.id), ['3'])
  assert.deepEqual(filterSellerListings(listings, 'sold').map((item) => item.id), ['4'])
  assert.deepEqual(filterSellerListings(listings, 'changes').map((item) => item.id), ['5'])
  assert.equal(filterSellerListings(listings, 'bogus').length, 5)
  assert.equal(sellerStatusFromParam('review'), 'review')
  assert.equal(sellerStatusFromParam('unknown'), 'all')
})

test('FR-08: seller attention list includes drafts, changes, and actionable orders', () => {
  assert.deepEqual(attentionListBuilder({}), [])
  assert.deepEqual(attentionListBuilder({ draftCount: 2, changesCount: 1, orderCount: 3 }), [
    { label: '2 drafts to finish', href: '/seller/listings?status=draft' },
    { label: '1 listing needs changes', href: '/seller/listings?status=changes' },
    { label: '3 orders need your action', href: '/seller/orders' },
  ])
})

test('FR-08: payout mask never exposes more than four account characters', () => {
  assert.equal(maskPayoutLabel({ configured: true, method: 'bank', last4: '12345678' }), 'Bank · ending 5678')
  assert.equal(maskPayoutLabel({ configured: true, method: 'easypaisa', last4: '12' }), 'Easypaisa · ending 12')
  assert.equal(maskPayoutLabel({ configured: false, method: 'bank', last4: '1234' }), 'Add payout details')
  assert.equal(maskPayoutLabel({ configured: true, method: 'bank', last4: 'abcd' }), 'Add payout details')
  assert.equal(maskPayoutLabel(), 'Add payout details')
})

test('FR-08: SellerDashboard has no raw server error rendering', async () => {
  const source = await readFile(new URL('../SellerDashboard.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /cause\.payload\?\.error/)
  assert.doesNotMatch(source, /cause\.message/)
})

test('FR-08: ListingWorkspace preserves form controls and draft handlers', async () => {
  const source = await readFile(new URL('../ListingWorkspace.jsx', import.meta.url), 'utf8')
  for (const name of ['title', 'mainCategoryId', 'subCategoryId', 'sizeOptionId', 'condition', 'askingPrice', 'description', 'embellishmentDetail', 'seoChoice', 'seoTitle', 'seoDescription']) {
    assert.match(source, new RegExp(`name=["']${name}["']`))
  }
  assert.match(source, /openDraftEditor/)
  assert.match(source, /saveDraft/)
  assert.match(source, /deleteDraft/)
})
