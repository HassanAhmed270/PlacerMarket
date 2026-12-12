import test from 'node:test'
import assert from 'node:assert/strict'
import { visibleAdminLinks } from './adminNavigation.js'

test('FR-05a: Admin navigation includes review, operations, trust, and account links', () => {
  const links = visibleAdminLinks('admin').map((link) => link.href)
  assert.ok(links.includes('/admin/seller-applications'))
  assert.ok(links.includes('/admin/listing-review'))
  assert.ok(links.includes('/admin/catalog'))
  assert.ok(links.includes('/admin/seller-payouts'))
  assert.ok(links.includes('/admin/held-funds'))
  assert.ok(links.includes('/admin/payout-settings'))
  assert.ok(links.includes('/admin/reviews'))
  assert.ok(links.includes('/admin/returns'))
  assert.ok(links.includes('/admin/chargebacks'))
  assert.ok(links.includes('/admin/consistency'))
  assert.ok(links.includes('/account'))
  assert.ok(links.includes('/account#password'))
})

test('FR-05a: Moderator navigation shows only listing review and personal account links', () => {
  const links = visibleAdminLinks('moderator').map((link) => link.href)
  assert.deepEqual(links, ['/admin/listing-review', '/account', '/account#password', '/account#authenticator-title'])
  assert.ok(!links.includes('/admin/seller-applications'))
  assert.ok(!links.includes('/admin/disputes'))
  assert.ok(!links.includes('/admin/orders'))
  assert.ok(!links.includes('/admin/exceptions'))
  assert.ok(!links.includes('/admin/refunds'))
  assert.ok(!links.includes('/admin/delivery-cities'))
  assert.ok(!links.includes('/admin/seller-payouts'))
  assert.ok(!links.includes('/admin/held-funds'))
  assert.ok(!links.includes('/admin/payout-settings'))
  assert.ok(!links.includes('/admin/reviews'))
})

test('FR-05a: Unknown role navigation shows no admin links', () => {
  const links = visibleAdminLinks('unknown').map((link) => link.href)
  assert.deepEqual(links, [])
  assert.ok(!links.includes('/admin/seller-payouts'))
  assert.ok(!links.includes('/admin/held-funds'))
  assert.ok(!links.includes('/admin/payout-settings'))
})
