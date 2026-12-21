import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { formatListingPrice, listingLocationLine, listingPhotoBadge, shouldShowPhoto } from './listingCard.js'

test('FR-24: listing card formats Pakistani prices', () => {
  assert.equal(formatListingPrice(12500), 'PKR 12,500')
  assert.equal(formatListingPrice('12500'), 'PKR 12,500')
  assert.equal(formatListingPrice(null), 'Price unavailable')
})

test('FR-24: listing card builds Size and City lines without empty parts', () => {
  assert.equal(listingLocationLine({ size: 'Medium', seller_city: 'Lahore' }), 'Medium · Lahore')
  assert.equal(listingLocationLine({ seller_city: 'Karachi' }), 'Karachi')
  assert.equal(listingLocationLine({ size: 'Large' }), 'Large')
  assert.equal(listingLocationLine({}), '')
})

test('FR-24: listing card photo badges are readable and precedence is reserved', () => {
  assert.equal(listingPhotoBadge({ reserved: true, imageCount: 3 }), 'Reserved')
  assert.equal(listingPhotoBadge({ imageCount: 3 }), '3 photos')
  assert.equal(listingPhotoBadge({ imageCount: 1 }), '')
})

test('FR-24: listing card image fallback decision is explicit', () => {
  assert.equal(shouldShowPhoto({ coverImageUrl: '/api/media/photo.jpg' }), true)
  assert.equal(shouldShowPhoto({ coverImageUrl: '' }), false)
  assert.equal(shouldShowPhoto({ coverImageUrl: '/api/media/photo.jpg' }, true), false)
})

test('FR-24: ListingGrid source uses coverImageUrl and has no drawn Poshaak placeholder', async () => {
  const source = await readFile(new URL('../BrowseComponents.jsx', import.meta.url), 'utf8')
  assert.match(source, /listing\.coverImageUrl/)
  assert.match(source, /onError/)
  assert.match(source, /No photo yet/)
  assert.doesNotMatch(source, /aria-hidden="true"><span>Poshaak/)
})
