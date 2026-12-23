import test from 'node:test'
import assert from 'node:assert/strict'
import { canAccess, navigationFor } from './navigation.js'
import { currentPageLabel, mobileBarItems, pathMatchesLink } from './adminShell.js'

function groupsFor(role, permissions) {
  return navigationFor({ authenticated: true, role, permissions }).adminGroups
}

function canAccessFor(role, permissions) {
  return (path) => canAccess(path, { role, permissions })
}

test('admin shell resolves detail routes to their parent page labels', () => {
  const groups = groupsFor('admin')
  assert.equal(currentPageLabel(groups, '/admin/orders'), 'Orders & money / Orders')
  assert.equal(currentPageLabel(groups, '/admin/orders/order-1'), 'Orders & money / Orders')
  assert.equal(currentPageLabel(groups, '/admin/listing-review'), 'Review / Listing review')
  assert.equal(currentPageLabel(groups, '/admin'), 'Admin')
  assert.equal(currentPageLabel(groups, '/admin/unknown'), 'Admin')
})

test('admin Home matches only its exact paths while detail routes match their parent link', () => {
  assert.equal(pathMatchesLink('/admin', '/admin'), true)
  assert.equal(pathMatchesLink('/admin/', '/admin'), true)
  assert.equal(pathMatchesLink('/admin/orders', '/admin'), false)
  assert.equal(pathMatchesLink('/admin/orders/abc', '/admin'), false)
  assert.equal(pathMatchesLink('/admin/orders/abc', '/admin/orders'), true)
  assert.equal(currentPageLabel(groupsFor('admin'), '/admin/orders/abc'), 'Orders & money / Orders')
})

test('admin mobile bar contains Home, first allowed destination, and Menu', () => {
  assert.deepEqual(
    mobileBarItems(groupsFor('admin'), canAccessFor('admin')),
    [
      { label: 'Home', href: '/admin' },
      { label: 'Orders', href: '/admin/orders' },
      { label: 'Menu', action: 'menu' },
    ],
  )
})

test('moderator mobile bar contains only Listing review and Menu', () => {
  assert.deepEqual(
    mobileBarItems(groupsFor('moderator'), canAccessFor('moderator')),
    [
      { label: 'Listing review', href: '/admin/listing-review' },
      { label: 'Menu', action: 'menu' },
    ],
  )
})

test('limited admin mobile bar picks only an allowed navigation link', () => {
  const permissions = ['dispute.review']
  assert.deepEqual(
    mobileBarItems(groupsFor('admin', permissions), canAccessFor('admin', permissions)),
    [
      { label: 'Home', href: '/admin' },
      { label: 'Disputes', href: '/admin/disputes' },
      { label: 'Menu', action: 'menu' },
    ],
  )
})
