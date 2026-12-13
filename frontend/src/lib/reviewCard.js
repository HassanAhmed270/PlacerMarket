import { formatPakistanDate } from './pakistanTime.js'
import { formatSellerPrice } from './sellerDashboard.js'

const REQUIRED_PHOTO_SLOTS = [
  ['front', 'Front'],
  ['back', 'Back'],
  ['other', 'Detail'],
]

function displayText(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

export function humanizeReviewFieldName(value) {
  return displayText(value)
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function displayUnit(value) {
  const unit = displayText(value)
  const normalized = unit.toLowerCase()
  if (normalized === 'inch' || normalized === 'inches') return 'in'
  if (['centimeter', 'centimeters', 'centimetre', 'centimetres'].includes(normalized)) return 'cm'
  return unit
}

function readableList(items) {
  if (items.length < 2) return items[0] || ''
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`
}

function formatMeasurement(measurement) {
  const label = humanizeReviewFieldName(measurement.fieldName || measurement.label)
  const value = displayText(measurement.value)
  if (!label || !value) return ''
  const unit = displayUnit(measurement.unit)
  return `${label} · ${value}${unit ? ` ${unit}` : ''}`
}

function formatListingCondition(value) {
  return humanizeReviewFieldName(value)
}

function reviewPhotoTiles(photos) {
  const items = Array.isArray(photos) ? photos : []
  const requiredSlots = REQUIRED_PHOTO_SLOTS.map(([slot, label]) => {
    const photo = items.find((item) => item.slot === slot)
    return {
      id: photo?.id || '',
      slot,
      label,
      imageUrl: photo?.imageUrl || '',
      processingState: photo?.processingState || 'missing',
      labelConfirmedAt: photo?.labelConfirmedAt || null,
      labelRejectedReason: photo?.labelRejectedReason || '',
      required: true,
    }
  })
  const optionalPhotos = items
    .filter((photo) => !REQUIRED_PHOTO_SLOTS.some(([slot]) => slot === photo.slot))
    .map((photo) => ({
      id: photo.id || '',
      slot: photo.slot || '',
      label: photo.slot ? humanizeReviewFieldName(photo.slot.replaceAll('_', ' ')) : 'Additional photo',
      imageUrl: photo.imageUrl || '',
      processingState: photo.processingState || 'unavailable',
      labelConfirmedAt: photo.labelConfirmedAt || null,
      labelRejectedReason: photo.labelRejectedReason || '',
      required: false,
    }))
  return [...requiredSlots, ...optionalPhotos]
}

export function getReviewCardViewModel(listing) {
  const seller = listing.seller || {}
  const sizeLabel = displayText(listing.size?.label)
  const memberSinceDate = seller.memberSince ? formatPakistanDate(seller.memberSince) : ''
  const measurements = (Array.isArray(listing.measurements) ? listing.measurements : [])
    .map(formatMeasurement)
    .filter(Boolean)
  const missingRequiredPhotos = REQUIRED_PHOTO_SLOTS
    .filter(([slot]) => !listing.photos?.some((photo) => photo.slot === slot && photo.processingState === 'ready'))
    .map(([, label]) => label)
  const attributes = [
    ['Color', listing.color],
    ['Brand', listing.brand],
    ['Fabric', listing.fabric_material],
  ].map(([label, value]) => ({ label, value: displayText(value) })).filter((item) => item.value)
  const price = listing.asking_price === null || listing.asking_price === undefined
    ? ''
    : formatSellerPrice(listing.asking_price)

  return {
    title: displayText(listing.title),
    price,
    condition: formatListingCondition(listing.condition),
    sellerName: displayText(seller.name),
    sellerCity: displayText(seller.cityName),
    memberSince: memberSinceDate && memberSinceDate !== '—' ? `member since ${memberSinceDate}` : '',
    categoryPath: [displayText(listing.mainCategory?.name), displayText(listing.subCategory?.name)]
      .filter(Boolean)
      .join(' › '),
    size: listing.size === null ? 'No size' : sizeLabel,
    description: displayText(listing.description),
    attributes,
    measurements,
    photos: reviewPhotoTiles(listing.photos),
    highValue: listing.is_high_value === true,
    evidenceSubmitted: listing.has_evidence_submitted === true,
    approveDisabled: missingRequiredPhotos.length > 0,
    approveDisabledReason: missingRequiredPhotos.length
      ? `Approval is disabled until ${readableList(missingRequiredPhotos)} ${missingRequiredPhotos.length === 1 ? 'photo is' : 'photos are'} ready.`
      : '',
    technicalDetails: [
      ['Listing ID', listing.id],
      ['Seller ID', seller.id || listing.seller_id],
      ['Category ID', listing.mainCategory?.id || listing.main_category_id],
      ['Sub-category ID', listing.subCategory?.id || listing.sub_category_id],
      ['Size option ID', listing.size?.id || listing.size_option_id],
    ].filter(([, value]) => displayText(value)).map(([label, value]) => ({ label, value: displayText(value) })),
  }
}
