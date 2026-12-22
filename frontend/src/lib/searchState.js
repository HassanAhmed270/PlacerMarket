import { buildSearchUrl } from './browse.js'

const FILTER_KEYS = [
  'mainCategoryId', 'subCategoryId', 'condition', 'minPrice', 'maxPrice',
  'cityId', 'colorId', 'brandId', 'fabricId',
]

export function resolveSearchRequest({ query = '', filters = {}, sizes = [], sort = '' } = {}, overrides = {}, cursor = '') {
  const normalizedQuery = String(overrides.query ?? query).trim()
  const resolvedFilters = { ...filters, ...(overrides.filters || {}) }
  const resolvedSizes = overrides.sizes ? [...overrides.sizes] : [...sizes]
  const resolvedSort = overrides.sort !== undefined
    ? (overrides.sort || (normalizedQuery ? 'relevance' : 'newest'))
    : (sort || (normalizedQuery ? 'relevance' : 'newest'))
  const hasFilters = resolvedSizes.length > 0 || FILTER_KEYS.some((key) => resolvedFilters[key])
  const url = buildSearchUrl({
    query: normalizedQuery,
    filters: { ...resolvedFilters, size: resolvedSizes },
    sort: normalizedQuery || hasFilters || overrides.sort !== undefined ? resolvedSort : '',
    cursor,
  })
  return {
    url,
    sort: resolvedSort,
    hasFilters,
    normalizedQuery,
  }
}
