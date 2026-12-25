const QUEUE_CARDS = [
  {
    id: 'disputes',
    href: '/admin/disputes',
    title: 'Disputes',
    meaning: 'Open cases waiting for staff',
    limit: 50,
    limitNote: 'Up to 50 per status',
  },
  {
    id: 'refunds',
    href: '/admin/refunds',
    title: 'Refunds needing attention',
    meaning: 'Failed refunds to review',
    limit: 20,
    limitNote: 'Up to 20 results',
  },
  {
    id: 'sellerPayouts',
    href: '/admin/ready-to-pay',
    title: 'Ready to pay',
    meaning: 'Initiated seller payouts awaiting payment',
    limit: 100,
    limitNote: 'Up to 100 initiated payouts',
  },
  {
    id: 'heldFunds',
    href: '/admin/held-funds',
    title: 'Held funds',
    meaning: 'Funds currently on hold',
    limit: 100,
    limitNote: 'Up to 100 held funds',
  },
  {
    id: 'exceptions',
    href: '/admin/exceptions',
    title: 'Order exceptions',
    meaning: 'Unresolved delivery exceptions',
    limit: 100,
    limitNote: 'Up to 100 results',
  },
  {
    id: 'sellerApplications',
    href: '/admin/seller-applications',
    title: 'Seller applications',
    meaning: 'Applications waiting for review',
    limit: null,
    limitNote: '',
  },
  {
    id: 'listingReview',
    href: '/admin/listing-review',
    title: 'Listing review',
    meaning: 'Listings waiting for review',
    limit: null,
    limitNote: '',
  },
]

export function buildQueueCards(canAccessFn) {
  if (typeof canAccessFn !== 'function') {
    throw new TypeError('An admin queue permission check is required.')
  }
  return QUEUE_CARDS.filter((card) => canAccessFn(card.href)).map((card) => ({ ...card }))
}

export function countLabel(count, limit) {
  return limit > 0 && count === limit ? `${count}+` : String(count)
}

export function emptyState(cards) {
  return cards.length > 0 && cards.every((card) => card.status === 'loaded' && card.count === 0)
}
