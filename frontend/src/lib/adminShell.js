const MOBILE_DESTINATIONS = [
  { label: 'Orders', href: '/admin/orders' },
  { label: 'Disputes', href: '/admin/disputes' },
  { label: 'Seller payouts', href: '/admin/seller-payouts' },
  { label: 'Listing review', href: '/admin/listing-review' },
]

export function pathMatchesLink(path, href) {
  if (href === '/admin') return path === '/admin' || path === '/admin/'
  return path === href || path.startsWith(`${href}/`)
}

export function currentPageLabel(groups, path) {
  for (const group of groups) {
    const link = group.links.find((item) => pathMatchesLink(path, item.href))
    if (link) return `${group.label} / ${link.label}`
  }
  return 'Admin'
}

export function mobileBarItems(groups, canAccessFn) {
  const items = []
  if (canAccessFn('/admin')) items.push({ label: 'Home', href: '/admin' })

  const groupLinks = groups.flatMap((group) => group.links)
  const destination = MOBILE_DESTINATIONS.find((item) =>
    groupLinks.some((link) => link.href === item.href) && canAccessFn(item.href)
  )
  if (destination) items.push(destination)
  items.push({ label: 'Menu', action: 'menu' })
  return items
}
