export function sellerStatusFromParam(param) {
  const allowed = ['draft', 'review', 'live', 'sold', 'changes']
  return allowed.includes(param) ? param : 'all'
}

export function filterSellerListings(listings = [], status = 'all') {
  const normalized = sellerStatusFromParam(status)
  if (normalized === 'all') return [...listings]
  if (normalized === 'draft') return listings.filter((item) => item.status === 'draft')
  if (normalized === 'review') return listings.filter((item) => item.status === 'pending_review')
  if (normalized === 'live') return listings.filter((item) => ['published', 'live'].includes(item.status))
  if (normalized === 'sold') return listings.filter((item) => item.status === 'sold')
  if (normalized === 'changes') return listings.filter((item) => ['rejected', 'unpublished'].includes(item.status))
  return [...listings]
}

export function attentionListBuilder({ draftCount = 0, changesCount = 0, orderCount = 0 } = {}) {
  const items = []
  if (draftCount > 0) items.push({ label: `${draftCount} draft${draftCount === 1 ? '' : 's'} to finish`, href: '/seller/listings?status=draft' })
  if (changesCount > 0) items.push({ label: `${changesCount} listing${changesCount === 1 ? '' : 's'} need${changesCount === 1 ? 's' : ''} changes`, href: '/seller/listings?status=changes' })
  if (orderCount > 0) items.push({ label: `${orderCount} order${orderCount === 1 ? '' : 's'} need${orderCount === 1 ? 's' : ''} your action`, href: '/seller/orders' })
  return items.slice(0, 4)
}

export function maskPayoutLabel(payout = {}) {
  if (!payout?.configured) return 'Add payout details'
  const raw = payout.last4
  const digits = typeof raw === 'string' || typeof raw === 'number' ? String(raw).replace(/\D/g, '').slice(-4) : ''
  if (!digits) return 'Add payout details'
  const method = String(payout.method || 'Payout').replace(/\b\w/g, (letter) => letter.toUpperCase())
  return `${method} · ending ${digits}`
}
