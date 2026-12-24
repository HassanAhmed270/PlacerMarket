import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildEditDraftPatch, prefillEditDraft } from './editDraftForm.js'

test('draft prefill maps snake-case listing fields and managed values to the edit form', () => {
  const form = prefillEditDraft({
    id: 'listing-1',
    title: 'Festive suit',
    main_category_id: 'main-1',
    sub_category_id: 'sub-1',
    size_option_id: 'size-m',
    condition: 'pre_owned',
    asking_price: '1250.50',
    description: 'Worn once',
    replica_disclosure: 'Not a replica',
    embellishment_detail: 'Hand embroidery',
    seo_choice: 'custom',
    seo_title: 'Festive outfit',
    seo_description: 'A detailed festive outfit.',
    color: 'Blue',
    fabric_material: 'Cotton',
    brand: 'Local label',
  }, {
    color: [{ id: 'color-blue', value: 'Blue' }],
    fabric: [{ id: 'fabric-cotton', value: 'Cotton' }],
    brand: [{ id: 'brand-local', value: 'Local label' }],
  })

  assert.deepEqual(form, {
    id: 'listing-1',
    title: 'Festive suit',
    mainCategoryId: 'main-1',
    subCategoryId: 'sub-1',
    sizeOptionId: 'size-m',
    condition: 'pre_owned',
    replicaDisclosure: 'Not a replica',
    askingPrice: '1250.50',
    description: 'Worn once',
    embellishmentDetail: 'Hand embroidery',
    seoChoice: 'custom',
    seoTitle: 'Festive outfit',
    seoDescription: 'A detailed festive outfit.',
    originalSubCategoryId: 'sub-1',
    originalSizeOptionId: 'size-m',
    colorChoice: 'color-blue',
    colorCustom: '',
    fabricChoice: 'fabric-cotton',
    fabricCustom: '',
    brandChoice: 'brand-local',
    brandCustom: '',
  })
})

test('draft prefill treats null and missing optional values as empty form values', () => {
  const form = prefillEditDraft({
    id: 'listing-2',
    main_category_id: null,
    sub_category_id: undefined,
    size_option_id: null,
    asking_price: null,
    description: null,
    replica_disclosure: null,
    embellishment_detail: null,
    color: null,
    fabric_material: null,
    brand: null,
  })

  for (const field of [
    'mainCategoryId', 'subCategoryId', 'sizeOptionId', 'askingPrice',
    'description', 'replicaDisclosure', 'embellishmentDetail',
    'colorChoice', 'colorCustom', 'fabricChoice', 'fabricCustom', 'brandChoice', 'brandCustom',
  ]) assert.equal(form[field], '', field)
  assert.equal(form.seoChoice, 'recommended')
})

test('edit patch contains visible form values and maps managed selections to supported API fields', () => {
  const patch = buildEditDraftPatch({
    title: 'Updated title',
    mainCategoryId: 'main-1',
    subCategoryId: 'sub-1',
    sizeOptionId: 'size-m',
    condition: 'pre_owned',
    replicaDisclosure: 'Disclosure',
    askingPrice: '1250.50',
    description: 'Description',
    embellishmentDetail: 'Embroidery',
    seoChoice: 'custom',
    seoTitle: 'Custom title',
    seoDescription: 'Custom description',
    colorChoice: 'color-blue',
    colorCustom: '',
    fabricChoice: 'custom',
    fabricCustom: 'Handloom cotton',
    brandChoice: '',
    brandCustom: '',
  })

  assert.deepEqual(patch, {
    title: 'Updated title',
    mainCategoryId: 'main-1',
    subCategoryId: 'sub-1',
    sizeOptionId: 'size-m',
    condition: 'pre_owned',
    replicaDisclosure: 'Disclosure',
    askingPrice: 1250.5,
    description: 'Description',
    embellishmentDetail: 'Embroidery',
    seoChoice: 'custom',
    seoTitle: 'Custom title',
    seoDescription: 'Custom description',
    colorId: 'color-blue',
    fabricMaterial: 'Handloom cotton',
    brand: null,
  })
})

test('edit patch omits empty required IDs and never sends an empty required size ID', () => {
  const patch = buildEditDraftPatch({
    title: 'Updated title',
    mainCategoryId: '',
    subCategoryId: null,
    sizeOptionId: '',
    condition: 'pre_owned',
    askingPrice: '10',
  }, { sizeRequired: true })

  assert.equal(Object.hasOwn(patch, 'mainCategoryId'), false)
  assert.equal(Object.hasOwn(patch, 'subCategoryId'), false)
  assert.equal(Object.hasOwn(patch, 'sizeOptionId'), false)
})

test('edit patch clears a prior size after category changes when the size selector is unavailable', () => {
  assert.equal(buildEditDraftPatch({
    title: 'Updated title',
    mainCategoryId: 'main-2',
    subCategoryId: 'sub-2',
    condition: 'brand_new',
    askingPrice: '10',
  }, { includeSizeOption: false, clearSizeOption: true }).sizeOptionId, null)
})
