const MAX_SIZE_FILTERS = 10

export function normalizeSizeFilters(values) {
  const candidates = Array.isArray(values) ? values : [values]
  return [...new Set(candidates
    .filter((value) => typeof value === 'string')
    .map((value) => value.trim())
    .filter(Boolean))].slice(0, MAX_SIZE_FILTERS)
}

export function toggleSizeFilter(values, value) {
  const selected = normalizeSizeFilters(values)
  if (selected.includes(value)) return selected.filter((item) => item !== value)
  if (selected.length >= MAX_SIZE_FILTERS) return selected
  return [...selected, value]
}

export async function loadSizeFilterOptions(api, { mainCategoryId, subCategoryId }) {
  if (subCategoryId) {
    const result = await api.getSizeOptions(subCategoryId)
    return result.options.map((option) => ({ value: option.id, label: option.label }))
  }
  if (!mainCategoryId) return []

  const subCategories = await api.getSubCategories(mainCategoryId)
  const resultSets = await Promise.all(subCategories.map((item) => api.getSizeOptions(item.id)))
  const optionsByLabel = new Map()
  for (const result of resultSets) {
    for (const option of result.options) {
      const key = option.label.toLocaleLowerCase()
      if (!optionsByLabel.has(key)) optionsByLabel.set(key, { value: option.label, label: option.label })
    }
  }
  return [...optionsByLabel.values()]
}

export function isSizeRequired(sizeSystem, condition) {
  return ['alpha', 'kids'].includes(sizeSystem) && condition !== 'custom_made'
}

export function withSizeOption(input, sizeOptionId) {
  return sizeOptionId ? { ...input, sizeOptionId } : input
}
