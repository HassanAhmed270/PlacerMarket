import assert from 'node:assert/strict'
import test from 'node:test'
import { routePreloadKey } from './preload.js'

test('route preloader maps only Search, public listing, Category, and Checkout routes', () => {
  const cases = [
    ['/search', 'search'],
    ['/listing/listing-1', 'listing'],
    ['/categories', 'category'],
    ['/category/clothing', 'category'],
    ['/category/clothing/shirts', 'category'],
    ['/checkout/listing-1', 'checkout'],
    ['/checkout/soon', null],
    ['/orders', null],
    ['/seller/listings', null],
    ['/listing', null],
  ]
  for (const [path, expected] of cases) {
    assert.equal(routePreloadKey(path), expected, path)
  }
})
