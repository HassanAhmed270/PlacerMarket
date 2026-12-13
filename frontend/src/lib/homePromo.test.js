import assert from 'node:assert/strict'
import test from 'node:test'
import { getHomeSellerPromo } from './homePromo.js'

test('FR-05a: home seller promo is hidden or role-appropriate for signed-in users', () => {
  assert.deepEqual(getHomeSellerPromo(null), {
    message: 'Sign in to create listings and manage your seller workspace.',
    href: '/register',
    label: 'Join Poshaak',
  })
  assert.deepEqual(getHomeSellerPromo({ role: 'seller' }), { href: '/seller', label: 'Seller dashboard' })
  assert.deepEqual(getHomeSellerPromo({ role: 'buyer' }), { href: '/sell', label: 'Sell with us' })
  assert.equal(getHomeSellerPromo({ role: 'admin' }), null)
  assert.equal(getHomeSellerPromo({ role: 'moderator' }), null)
})
