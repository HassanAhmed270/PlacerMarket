import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buyState, factsList, statusPill, clampIndex, slideIndexFromScroll } from './listingDetail.js'

test('FR-25: listing buy state follows availability, reservation, and message rules', () => {
  assert.deepEqual(buyState('available', false, true), { primary: 'buy', canMessage: true })
  assert.deepEqual(buyState('available', true, true), { primary: 'reserved', canMessage: true })
  assert.deepEqual(buyState('sold', false, false), { primary: 'sold', canMessage: false })
  assert.deepEqual(buyState('unavailable', false, false), { primary: 'none', canMessage: false })
})

test('FR-25: listing facts omit missing values and normalize condition words', () => {
  assert.deepEqual(factsList({}), [])
  assert.deepEqual(factsList({
    condition: 'pre_owned',
    size: 'M',
    color: 'Maroon',
    brand: 'Sana',
    fabric_material: 'Silk',
  }), [
    { label: 'Condition', value: 'Pre owned' },
    { label: 'Size', value: 'M' },
    { label: 'Colour', value: 'Maroon' },
    { label: 'Brand', value: 'Sana' },
    { label: 'Fabric', value: 'Silk' },
  ])
})

test('FR-25: listing status pills are readable and text-based', () => {
  assert.deepEqual(statusPill('available', false), { label: 'Available', tone: 'available' })
  assert.deepEqual(statusPill('available', true), { label: 'Reserved', tone: 'reserved' })
  assert.deepEqual(statusPill('sold', false), { label: 'Sold', tone: 'sold' })
})

test('FR-25: gallery index helpers clamp and follow horizontal scroll', () => {
  assert.equal(clampIndex(-2, 5), 0)
  assert.equal(clampIndex(99, 5), 4)
  assert.equal(clampIndex(2.6, 5), 3)
  assert.equal(slideIndexFromScroll(400, 200, 5), 2)
  assert.equal(slideIndexFromScroll(0, 200, 5), 0)
  assert.equal(slideIndexFromScroll(900, 200, 5), 4)
})

test('FR-25: listing detail source uses scroll-snap, sticky actions, and static not-found copy', async () => {
  const source = await readFile(new URL('../PublicListingDetail.jsx', import.meta.url), 'utf8')
  const css = await readFile(new URL('../ListingDetail.css', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /setActionError\(cause\.message/)
  assert.doesNotMatch(source, /cause\.message/)
  assert.match(source, /robotsMeta\.content = result\.sold/)
  assert.match(css, /scroll-snap-type: x mandatory/)
  assert.match(css, /listing-mobile-action-bar/)
})
