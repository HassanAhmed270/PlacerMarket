import test from 'node:test'
import assert from 'node:assert/strict'
import { activeFilterChips, countActiveFilters, priceQuickRanges } from './searchFilters.js'

test('FR-22: search filter chips handle empty and all filters', () => {
  assert.deepEqual(activeFilterChips(), [])
  const lookups = {
    categories: [{ id: 'cat', name: 'Bridal' }],
    subCategories: [{ id: 'sub', name: 'Lehenga' }],
    cities: [{ id: 'city', name: 'Lahore' }],
    colors: [{ id: 'color', value: 'Red' }],
    brands: [{ id: 'brand', value: 'Test Brand' }],
    fabrics: [{ id: 'fabric', value: 'Silk' }],
  }
  const filters = {
    mainCategoryId: 'cat', subCategoryId: 'sub', condition: 'brand_new',
    cityId: 'city', colorId: 'color', brandId: 'brand', fabricId: 'fabric',
    minPrice: '5000', maxPrice: '20000',
  }
  const chips = activeFilterChips({ filters, sizes: ['M', 'L'], lookups })
  assert.deepEqual(chips.map((chip) => chip.label), [
    'Bridal', 'Lehenga', 'Brand new', 'Lahore', 'Red', 'Test Brand', 'Silk',
    'PKR 5,000–20,000', 'Size M', 'Size L',
  ])
  assert.equal(countActiveFilters({ filters, sizes: ['M', 'L'], lookups }), 10)
})

test('FR-22: search filter chips handle price min, max, unknown ids, and sort', () => {
  assert.equal(activeFilterChips({ filters: { minPrice: '5000' } })[0].label, 'From PKR 5,000')
  assert.equal(activeFilterChips({ filters: { maxPrice: '5000' } })[0].label, 'Under PKR 5,000')
  assert.equal(activeFilterChips({ filters: { minPrice: '25000' } })[0].label, 'Over PKR 20,000')
  const unknown = activeFilterChips({
    filters: { cityId: '123e4567-e89b-12d3-a456-426614174000' },
    lookups: { cities: [] },
  })
  assert.deepEqual(unknown, [])
  assert.equal(countActiveFilters({ filters: { cityId: 'city' }, sizes: [], lookups: { cities: [] } }), 0)
  assert.equal(countActiveFilters({ filters: {}, sizes: [], lookups: {} }), 0)
})

test('FR-22: search quick ranges expose the same three price ranges', () => {
  assert.deepEqual(priceQuickRanges.map((range) => range.label), ['Under 5,000', '5,000–20,000', 'Over 20,000'])
})
