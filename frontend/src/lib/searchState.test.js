import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveSearchRequest } from './searchState.js'
import { buildSearchUrl } from './browse.js'

test('FR-22: sort overrides resolve correctly with and without query', () => {
  for (const sort of ['relevance', 'newest', 'price-asc', 'price-desc']) {
    assert.equal(resolveSearchRequest({ query: 'kurta', filters: {}, sizes: [], sort: 'newest' }, { sort }).sort, sort)
  }
  assert.equal(resolveSearchRequest({ query: '', filters: {}, sizes: [], sort: '' }, { sort: 'price-asc' }).sort, 'price-asc')
  assert.equal(resolveSearchRequest({ query: '', filters: {}, sizes: [], sort: '' }, { sort: '' }).sort, 'newest')
  assert.equal(resolveSearchRequest({ query: 'kurta', filters: {}, sizes: [], sort: '' }, { sort: '' }).sort, 'relevance')
})

test('FR-22: chip removals resolve category, price, size, condition, and colour', () => {
  const base = {
    query: 'dress',
    filters: { mainCategoryId: 'cat1', subCategoryId: 'sub1', condition: 'pre_owned', colorId: 'col1', minPrice: '5000', maxPrice: '20000' },
    sizes: ['M', 'L', 'XL'],
    sort: 'newest',
  }
  assert.equal(resolveSearchRequest(base, { filters: { ...base.filters, mainCategoryId: '', subCategoryId: '', condition: 'pre_owned', colorId: 'col1', minPrice: '5000', maxPrice: '20000' }, sizes: [] }).url.includes('mainCategoryId'), false)
  assert.equal(resolveSearchRequest(base, { filters: { ...base.filters, minPrice: '', maxPrice: '' } }).url.includes('minPrice'), false)
  assert.equal(resolveSearchRequest(base, { filters: { ...base.filters, maxPrice: '' } }).url.includes('maxPrice'), false)
  assert.equal(resolveSearchRequest(base, { sizes: ['L', 'XL'] }).url.includes('size=L'), true)
  assert.equal(resolveSearchRequest(base, { filters: { ...base.filters, condition: '' } }).url.includes('condition'), false)
  assert.equal(resolveSearchRequest(base, { filters: { ...base.filters, colorId: '' } }).url.includes('colorId'), false)
})

test('FR-22: empty state and cursor produce stable URLs', () => {
  const empty = resolveSearchRequest({ query: '', filters: {}, sizes: [], sort: '' })
  assert.equal(empty.url, '/search')
  assert.equal(empty.hasFilters, false)
  const cursor = resolveSearchRequest({ query: 'kurta', filters: {}, sizes: [], sort: 'newest' }, {}, 'cursor-123')
  assert.equal(cursor.url, '/search?q=kurta&sort=newest&cursor=cursor-123')
})

test('FR-22: overrides do not mutate inputs and unchanged URL matches buildSearchUrl', () => {
  const filters = { colorId: 'col1', cityId: 'city1' }
  const sizes = ['M', 'L']
  const snapshot = JSON.stringify({ filters, sizes })
  const result = resolveSearchRequest({ query: 'kurta', filters, sizes, sort: 'newest' }, { sort: 'price-asc' })
  assert.equal(JSON.stringify({ filters, sizes }), snapshot)
  const unchanged = resolveSearchRequest({ query: 'kurta', filters, sizes, sort: 'newest' })
  assert.equal(unchanged.url, buildSearchUrl({ query: 'kurta', filters: { ...filters, size: sizes }, sort: 'newest', cursor: '' }))
  assert.equal(result.url, buildSearchUrl({ query: 'kurta', filters: { ...filters, size: sizes }, sort: 'price-asc', cursor: '' }))
})
