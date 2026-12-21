export function formatListingPrice(value) {
  if (value === null || value === undefined || value === '') return 'Price unavailable'
  const amount = Number(value)
  return Number.isFinite(amount)
    ? `PKR ${new Intl.NumberFormat('en-PK').format(amount)}`
    : 'Price unavailable'
}

export function listingLocationLine(listing = {}) {
  return [listing.size, listing.seller_city || listing.city].filter(Boolean).join(' · ')
}

export function listingPhotoBadge(listing = {}) {
  if (listing.reserved) return 'Reserved'
  const count = Number(listing.imageCount || 0)
  return count > 1 ? `${count} photos` : ''
}

export function shouldShowPhoto(listing = {}, imageFailed = false) {
  return !imageFailed && typeof listing?.coverImageUrl === 'string' && listing.coverImageUrl.trim().length > 0
}
