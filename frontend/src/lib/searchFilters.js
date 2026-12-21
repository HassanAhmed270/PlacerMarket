export const priceQuickRanges = [
  { key: 'under', label: 'Under 5,000', minPrice: '', maxPrice: '5000' },
  { key: 'middle', label: '5,000–20,000', minPrice: '5000', maxPrice: '20000' },
  { key: 'over', label: 'Over 20,000', minPrice: '20001', maxPrice: '' },
]

function formatPkr(value) {
  return `PKR ${new Intl.NumberFormat('en-PK').format(Number(value))}`
}

function lookupName(lookups, key, id) {
  const list = lookups?.[key] || []
  return list.find((item) => String(item.id) === String(id))?.name || list.find((item) => String(item.id) === String(id))?.value || ''
}

export function activeFilterChips({ query = '', filters = {}, sizes = [], lookups = {} } = {}) {
  const chips = []
  const add = (key, label) => { if (label) chips.push({ key, label, remove: key }) }
  if (filters.mainCategoryId) add('mainCategoryId', lookupName(lookups, 'categories', filters.mainCategoryId))
  if (filters.subCategoryId) add('subCategoryId', lookupName(lookups, 'subCategories', filters.subCategoryId))
  if (filters.condition) {
    const conditions = { brand_new: 'Brand new', pre_owned: 'Pre-owned', custom_made: 'Custom made', replica: 'Replica' }
    add('condition', conditions[filters.condition] || '')
  }
  if (filters.cityId) add('cityId', lookupName(lookups, 'cities', filters.cityId))
  if (filters.colorId) add('colorId', lookupName(lookups, 'colors', filters.colorId))
  if (filters.brandId) add('brandId', lookupName(lookups, 'brands', filters.brandId))
  if (filters.fabricId) add('fabricId', lookupName(lookups, 'fabrics', filters.fabricId))
  const min = filters.minPrice ? Number(filters.minPrice) : null
  const max = filters.maxPrice ? Number(filters.maxPrice) : null
  if (Number.isFinite(min) && Number.isFinite(max) && min && max) {
    add('price', `PKR ${new Intl.NumberFormat('en-PK').format(min)}–${new Intl.NumberFormat('en-PK').format(max)}`)
  } else if (Number.isFinite(max) && max) {
    add('maxPrice', `Under ${formatPkr(max)}`)
  } else if (Number.isFinite(min) && min) {
    if (min > 20000) add('minPrice', `Over PKR 20,000`)
    else add('minPrice', `From ${formatPkr(min)}`)
  }
  for (const size of sizes) add(`size:${size}`, `Size ${size}`)
  return chips
}

export function countActiveFilters(input = {}) {
  return activeFilterChips(input).length
}
