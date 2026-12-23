import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { canAccess } from './navigation.js'
import { buildQueueCards, countLabel, emptyState } from './adminHome.js'

function adminHomePermissionCheck(role, permissions) {
  return (href) =>
    canAccess('/admin', { role, permissions }) &&
    canAccess(href, { role, permissions })
}

test('admin queue cards follow urgency order and include only permitted admin links', () => {
  const cards = buildQueueCards(adminHomePermissionCheck('admin'))
  assert.deepEqual(cards.map((card) => card.id), [
    'disputes',
    'refunds',
    'sellerPayouts',
    'heldFunds',
    'exceptions',
    'sellerApplications',
    'listingReview',
  ])
})

test('limited admin queue cards match its explicit permission set', () => {
  const permissions = ['dispute.review', 'refund.view']
  const cards = buildQueueCards(adminHomePermissionCheck('admin', permissions))
  assert.deepEqual(cards.map((card) => card.id), ['disputes', 'refunds'])
})

test('moderator does not receive Admin Home queue cards', () => {
  assert.deepEqual(buildQueueCards(adminHomePermissionCheck('moderator')), [])
})

test('queue counts show a plus only when a bounded result reaches its limit', () => {
  assert.equal(countLabel(0, 20), '0')
  assert.equal(countLabel(7, 20), '7')
  assert.equal(countLabel(20, 20), '20+')
  assert.equal(countLabel(20, null), '20')
})

test('empty queue state requires every card to have loaded with zero items', () => {
  assert.equal(emptyState([]), false)
  assert.equal(emptyState([{ status: 'loaded', count: 0 }, { status: 'loaded', count: 0 }]), true)
  assert.equal(emptyState([{ status: 'loaded', count: 0 }, { status: 'loaded', count: 1 }]), false)
  assert.equal(emptyState([{ status: 'loaded', count: 0 }, { status: 'loading', count: 0 }]), false)
  assert.equal(emptyState([{ status: 'loaded', count: 0 }, { status: 'error', count: 0 }]), false)
})

test('Admin Home calls each queue endpoint only after its matching permission check', async () => {
  const source = await readFile(new URL('../AdminHome.jsx', import.meta.url), 'utf8')
  const guardedEndpoints = [
    ['/admin/disputes', 'api.getAdminDisputes'],
    ['/admin/refunds', 'api.getAdminRefundsNeedingAttention'],
    ['/admin/seller-payouts', 'api.getAdminSellerPayouts'],
    ['/admin/held-funds', 'api.getAdminHeldFunds'],
    ['/admin/exceptions', 'api.getAdminExceptions'],
    ['/admin/seller-applications', 'api.getAdminApplications'],
    ['/admin/listing-review', 'api.getListingModerationQueue'],
  ]
  for (const [href, endpoint] of guardedEndpoints) {
    assert.match(source, new RegExp(`if \\(!queuePermitted\\('${href.replaceAll('/', '\\/')}', role\\)\\)[\\s\\S]*?${endpoint.replaceAll('.', '\\.')}`))
  }
  assert.doesNotMatch(source, /toLocaleString/)
})

test('Admin App keeps access denial and the unknown-admin-page Orders fallback', async () => {
  const source = await readFile(new URL('../AdminApp.jsx', import.meta.url), 'utf8')
  assert.match(source, /if \(!canAccess\(/)
  assert.match(source, /You don't have access to this page/)
  assert.match(source, /else page = <AdminOrders \/>/)
  assert.match(source, /path === '\/admin' \|\| path === '\/admin\/'/)
})
