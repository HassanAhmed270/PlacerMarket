import test from 'node:test'
import assert from 'node:assert/strict'
import {
  accessibleNavigationItems,
  canAccess,
  isPublicRoute,
  mobileMenuReducer,
  navigationFor,
} from './navigation.js'

test('FR-05a: navigation exposes only role-appropriate links for each account type', () => {
  const guests = navigationFor()
  assert.deepEqual(guests.headerLinks.map((item) => item.label), ['Explore', 'About', 'Sell with us', 'Sign in'])
  assert.deepEqual(guests.profileMenu, [])

  const buyer = navigationFor({ authenticated: true, role: 'buyer' })
  assert.ok(buyer.headerLinks.some((item) => item.href === '/favorites'))
  assert.ok(!buyer.profileMenu.some((item) => item.href?.startsWith('/admin')))

  const seller = navigationFor({ authenticated: true, role: 'seller' })
  assert.ok(seller.headerLinks.some((item) => item.href === '/seller'))
  assert.ok(!seller.headerLinks.some((item) => item.href === '/sell'))

  const moderator = navigationFor({ authenticated: true, role: 'moderator' })
  assert.deepEqual(moderator.adminGroups.flatMap((group) => group.links).map((item) => item.href), ['/admin/listing-review', '/account', '/account#password', '/account#authenticator-title'])
  assert.equal(moderator.profileMenu.find((item) => item.label === 'Moderation')?.href, '/admin/listing-review')

  const admin = navigationFor({ authenticated: true, role: 'admin' })
  assert.ok(admin.adminGroups.flatMap((group) => group.links).some((item) => item.href === '/admin/seller-applications'))
  assert.ok(admin.adminGroups.flatMap((group) => group.links).some((item) => item.href === '/admin/reports/sales'))
  assert.ok(admin.adminGroups.flatMap((group) => group.links).some((item) => item.href === '/admin/ready-to-pay'))
  assert.equal(canAccess('/admin/reports/sales', { role: 'admin' }), true)
  assert.equal(canAccess('/admin/ready-to-pay', { role: 'admin' }), true)
  assert.equal(canAccess('/admin/ready-to-pay', { role: 'admin', permissions: ['payout.review'] }), false)
  assert.equal(canAccess('/admin/ready-to-pay', { role: 'admin', permissions: ['payout.record'] }), true)
  assert.equal(canAccess('/admin/reports/sales', { role: 'moderator' }), false)
  assert.ok(!navigationFor({ authenticated: true, role: 'unknown' }).profileMenu.some((item) => item.href?.startsWith('/admin')))
})

test('FR-05a: explicit staff permissions restrict navigation and direct routes', () => {
  const user = { role: 'admin', permissions: ['listing.review'] }
  const links = navigationFor({ authenticated: true, ...user }).adminGroups.flatMap((group) => group.links)
  assert.deepEqual(links.map((item) => item.href), ['/admin/listing-review', '/account', '/account#password', '/account#authenticator-title'])
  assert.equal(canAccess('/admin/listing-review', user), true)
  assert.equal(canAccess('/admin/seller-applications', user), false)
  assert.equal(canAccess('/admin/orders', user), false)
})

test('FR-05a: mobile navigation filters links by direct-route access for each role', () => {
  const links = [
    { label: 'Explore', href: '/#categories' },
    { label: 'Favorites', href: '/favorites' },
    { label: 'Seller dashboard', href: '/seller' },
    { label: 'Admin orders', href: '/admin/orders' },
  ]

  assert.deepEqual(accessibleNavigationItems(links, { role: 'buyer' }).map((item) => item.label), ['Explore', 'Favorites'])
  assert.deepEqual(accessibleNavigationItems(links, { role: 'seller' }).map((item) => item.label), ['Explore', 'Favorites', 'Seller dashboard'])
  assert.deepEqual(accessibleNavigationItems(links, { role: 'moderator' }).map((item) => item.label), ['Explore'])
  assert.deepEqual(accessibleNavigationItems(links, { role: 'admin', permissions: ['order.view_admin'] }).map((item) => item.label), ['Explore', 'Seller dashboard', 'Admin orders'])
  assert.equal(canAccess('/favorites', { role: 'admin' }), true)
})

test('FR-05a: mobile menu closes on Escape and route changes', () => {
  assert.equal(mobileMenuReducer(true, { type: 'escape' }), false)
  assert.equal(mobileMenuReducer(true, { type: 'route-change' }), false)
  assert.equal(mobileMenuReducer(true, { type: 'outside' }), false)
  assert.equal(mobileMenuReducer(false, { type: 'toggle' }), true)
})

test('FR-05a: direct routes deny guests, buyers, and moderators from unsupported admin pages', () => {
  assert.equal(canAccess('/account', null), false)
  assert.equal(canAccess('/admin/orders', { role: 'buyer' }), false)
  assert.equal(canAccess('/admin/seller-applications', { role: 'moderator' }), false)
  assert.equal(canAccess('/admin/listing-review', { role: 'moderator' }), true)
  assert.equal(canAccess('/orders', { role: 'moderator' }), false)
  assert.equal(canAccess('/moderation', { role: 'admin', permissions: [] }), false)
  assert.equal(canAccess('/moderation', { role: 'moderator' }), true)
  assert.equal(canAccess('/admin/listing-review', { role: 'moderator' }), true)
  assert.equal(canAccess('/seller/listings', { role: 'buyer' }), true)
  assert.equal(canAccess('/seller', { role: 'buyer' }), false)
})

test('FR-05a: bottom navigation contains only role-allowed links', () => {
  const roles = [
    [null, false],
    ['buyer', true],
    ['seller', true],
    ['admin', true],
  ]
  for (const [role, authenticated] of roles) {
    const nav = navigationFor({ authenticated, role })
    assert.deepEqual(nav.bottomBarItems.map((item) => item.label).slice(0, 2), ['Home', 'Search'])
    for (const item of nav.bottomBarItems) {
      if (item.href === '/favorites') assert.equal(canAccess('/favorites', role ? { role } : null), true)
      if (item.href === '/account') assert.equal(canAccess('/account', { role }), true)
    }
  }
  assert.equal(navigationFor().bottomBarItems.some((item) => item.href === '/favorites'), false)
  assert.equal(navigationFor({ authenticated: true, role: 'moderator' }).bottomBarItems.some((item) => item.href === '/favorites'), false)
})

test('FR-08: seller navigation exposes no admin or duplicate seller links', () => {
  for (const role of ['seller', 'admin']) {
    const nav = navigationFor({ authenticated: true, role })
    assert.deepEqual(nav.sellerBottomItems.map((item) => item.label), ['Overview', 'Listings', 'Orders', 'More'])
    assert.deepEqual(nav.sellerMoreItems.map((item) => item.label), ['New listing', 'Payouts', 'Profile', 'Shop as a buyer'])
    assert.ok(nav.sellerBottomItems.every((item) => !item.href?.startsWith('/admin')))
  }
  for (const role of [null, 'buyer', 'moderator']) {
    const nav = navigationFor({ authenticated: role !== null, role })
    assert.deepEqual(nav.sellerBottomItems || [], [])
    assert.deepEqual(nav.sellerMoreItems || [], [])
  }
})

test('public route classification leaves user-specific areas protected', () => {
  const cases = [
    ['/', true],
    ['/search', true],
    ['/categories', true],
    ['/category/clothing', true],
    ['/listing/listing-1', true],
    ['/about', true],
    ['/login', true],
    ['/register', true],
    ['/account', false],
    ['/favorites', false],
    ['/checkout/listing-1', false],
    ['/orders', false],
    ['/seller', false],
  ]
  for (const [path, expected] of cases) assert.equal(isPublicRoute(path), expected, path)
})
