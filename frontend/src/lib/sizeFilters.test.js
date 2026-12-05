import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  isSizeRequired,
  loadSizeFilterOptions,
  normalizeSizeFilters,
  toggleSizeFilter,
  withSizeOption,
} from './sizeFilters.js'

test('FR-15: size options use IDs for sub-categories and deduplicate main-category labels', async () => {
  const api = {
    getSubCategories: async () => [{ id: 'sub-1' }, { id: 'sub-2' }],
    getSizeOptions: async (id) => ({
      sizeSystem: 'alpha',
      options: id === 'sub-1'
        ? [{ id: 'size-xs', label: 'XS' }, { id: 'size-m', label: 'M' }]
        : [{ id: 'other-m', label: 'm' }, { id: 'other-l', label: 'L' }],
    }),
  }

  assert.deepEqual(await loadSizeFilterOptions(api, { subCategoryId: 'sub-1' }), [
    { value: 'size-xs', label: 'XS' },
    { value: 'size-m', label: 'M' },
  ])
  assert.deepEqual(await loadSizeFilterOptions(api, { mainCategoryId: 'main-1' }), [
    { value: 'XS', label: 'XS' },
    { value: 'M', label: 'M' },
    { value: 'L', label: 'L' },
  ])
})

test('FR-15: size filters are unique, capped at ten, and custom-made sizes are optional', () => {
  const values = Array.from({ length: 11 }, (_, index) => `size-${index}`)
  assert.equal(normalizeSizeFilters([...values, 'size-0']).length, 10)
  assert.equal(toggleSizeFilter(values.slice(0, 10), 'size-10').length, 10)
  assert.deepEqual(toggleSizeFilter(['size-1', 'size-2'], 'size-1'), ['size-2'])
  assert.equal(isSizeRequired('alpha', 'pre_owned'), true)
  assert.equal(isSizeRequired('kids', 'brand_new'), true)
  assert.equal(isSizeRequired('alpha', 'custom_made'), false)
  assert.equal(isSizeRequired('none', 'pre_owned'), false)
  assert.deepEqual(withSizeOption({ title: 'Kurta' }, 'size-m'), { title: 'Kurta', sizeOptionId: 'size-m' })
  assert.deepEqual(withSizeOption({ title: 'Kurta' }, ''), { title: 'Kurta' })
})
