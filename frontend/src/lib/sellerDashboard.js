const STATUS_LABELS = Object.freeze({
  draft: 'Draft',
  pending_review: 'Pending review',
  published: 'Live',
  live: 'Live',
  sold: 'Sold',
  rejected: 'Changes requested',
  unpublished: 'Changes requested',
})

export function sellerStatusLabel(status) {
  return STATUS_LABELS[status] || 'Needs attention'
}

export function summarizeSellerListings(listings) {
  const summary = { draft: 0, pending: 0, live: 0, sold: 0 }
  for (const listing of listings) {
    if (listing.status === 'draft') summary.draft += 1
    else if (listing.status === 'pending_review') summary.pending += 1
    else if (['published', 'live'].includes(listing.status)) summary.live += 1
    else if (listing.status === 'sold') summary.sold += 1
  }
  return summary
}

export function formatSellerPrice(value) {
  const amount = Number(value)
  return Number.isFinite(amount) ? `PKR ${new Intl.NumberFormat('en-PK').format(amount)}` : 'Price unavailable'
}

export function createSingleFlight() {
  let inFlight = null
  return (action) => {
    if (inFlight) return inFlight
    inFlight = Promise.resolve().then(action).finally(() => { inFlight = null })
    return inFlight
  }
}
