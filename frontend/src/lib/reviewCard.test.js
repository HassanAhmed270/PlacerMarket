import assert from 'node:assert/strict'
import test from 'node:test'
import { getReviewCardViewModel, humanizeReviewFieldName } from './reviewCard.js'

function completeListing() {
  return {
    id: 'listing-id',
    title: 'Linen dress',
    asking_price: '4000',
    condition: 'gently_used',
    description: 'A lightly worn summer dress.',
    color: 'Blue',
    brand: 'Atelier',
    fabric_material: 'Linen',
    seller_id: 'seller-id',
    main_category_id: 'category-id',
    sub_category_id: 'sub-category-id',
    size_option_id: 'size-id',
    seller: {
      id: 'seller-id',
      name: 'Amina Khan',
      cityName: 'Lahore',
      memberSince: '2025-01-03T12:00:00.000Z',
    },
    mainCategory: { id: 'category-id', name: "Women's" },
    subCategory: { id: 'sub-category-id', name: 'Dresses', sizeSystem: 'alpha' },
    size: { id: 'size-id', label: 'M' },
    measurements: [
      { fieldName: 'waist', label: 'waist', unit: 'inches', value: '30' },
      { fieldName: 'chest_size', label: 'chest_size', unit: 'cm', value: '82' },
    ],
    photos: [
      { id: 'front-id', slot: 'front', processingState: 'ready' },
      { id: 'back-id', slot: 'back', processingState: 'ready' },
      { id: 'detail-id', slot: 'other', processingState: 'ready' },
    ],
    is_high_value: true,
    has_evidence_submitted: true,
  }
}

test('FR-19: review card model presents names, price, condition, attributes, and measurements', () => {
  const model = getReviewCardViewModel(completeListing())

  assert.equal(model.title, 'Linen dress')
  assert.equal(model.price, 'PKR 4,000')
  assert.equal(model.condition, 'Gently Used')
  assert.equal(model.sellerName, 'Amina Khan')
  assert.equal(model.sellerCity, 'Lahore')
  assert.match(model.memberSince, /^member since /)
  assert.equal(model.categoryPath, "Women's › Dresses")
  assert.equal(model.size, 'M')
  assert.equal(model.description, 'A lightly worn summer dress.')
  assert.deepEqual(model.attributes, [
    { label: 'Color', value: 'Blue' },
    { label: 'Brand', value: 'Atelier' },
    { label: 'Fabric', value: 'Linen' },
  ])
  assert.deepEqual(model.measurements, ['Waist · 30 in', 'Chest Size · 82 cm'])
  assert.equal(model.highValue, true)
  assert.equal(model.evidenceSubmitted, true)
})

test('FR-19: review card model handles no size and empty measurements', () => {
  const model = getReviewCardViewModel({
    size: null,
    measurements: [],
    photos: [],
  })

  assert.equal(model.size, 'No size')
  assert.deepEqual(model.measurements, [])
  assert.equal(model.sellerName, '')
  assert.equal(model.categoryPath, '')
})

test('FR-19: review card approves only when all required photos are ready', () => {
  const listing = completeListing()
  assert.equal(getReviewCardViewModel(listing).approveDisabled, false)

  listing.photos[1].processingState = 'processing'
  const blocked = getReviewCardViewModel(listing)
  assert.equal(blocked.approveDisabled, true)
  assert.equal(blocked.approveDisabledReason, 'Approval is disabled until Back photo is ready.')
})

test('FR-19: review measurement names replace underscores and are capitalized', () => {
  assert.equal(humanizeReviewFieldName('upper_chest'), 'Upper Chest')
})
