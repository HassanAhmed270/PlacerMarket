export function buyState(viewState, reserved, canMessage) {
  if (viewState === 'sold') return { primary: 'sold', canMessage: Boolean(canMessage) }
  if (reserved) return { primary: 'reserved', canMessage: Boolean(canMessage) }
  if (viewState === 'available') return { primary: 'buy', canMessage: Boolean(canMessage) }
  return { primary: 'none', canMessage: Boolean(canMessage) }
}

export function statusPill(viewState, reserved) {
  if (reserved) return { label: 'Reserved', tone: 'reserved' }
  if (viewState === 'sold') return { label: 'Sold', tone: 'sold' }
  if (viewState === 'available') return { label: 'Available', tone: 'available' }
  return { label: 'Unavailable', tone: 'unavailable' }
}

export function factsList(listing = {}) {
  const facts = []
  if (listing.condition) {
    const words = {
      brand_new: 'Brand new',
      pre_owned: 'Pre owned',
      custom_made: 'Custom made',
      replica: 'Replica',
    }
    facts.push({ label: 'Condition', value: words[listing.condition] || String(listing.condition).replaceAll('_', ' ') })
  }
  if (listing.size) facts.push({ label: 'Size', value: listing.size })
  if (listing.color) facts.push({ label: 'Colour', value: listing.color })
  if (listing.brand) facts.push({ label: 'Brand', value: listing.brand })
  if (listing.fabric_material) facts.push({ label: 'Fabric', value: listing.fabric_material })
  return facts
}

export function clampIndex(index, count) {
  if (!Number.isFinite(count) || count <= 0) return 0
  const numeric = Number.isFinite(index) ? index : 0
  return Math.max(0, Math.min(count - 1, Math.round(numeric)))
}

export function slideIndexFromScroll(scrollLeft, width, count) {
  if (!Number.isFinite(count) || count <= 0) return 0
  if (!Number.isFinite(width) || width <= 0) return 0
  return clampIndex(scrollLeft / width, count)
}

export function primaryImageUrl(listing = {}) {
  if (Array.isArray(listing.images)) {
    const first = listing.images.find((image) => typeof image?.image_url === 'string' && image.image_url.trim())
    if (first) return first.image_url.trim()
  }
  if (typeof listing.coverImageUrl === 'string' && listing.coverImageUrl.trim()) {
    return listing.coverImageUrl.trim()
  }
  return null
}
