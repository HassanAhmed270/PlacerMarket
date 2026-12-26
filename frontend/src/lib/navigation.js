const PUBLIC = [
  { label: 'Explore', href: '/#categories' },
  { label: 'About', href: '/about' },
]

const SELLER_AREA = [
  { label: 'Overview', href: '/seller' },
  { label: 'Listings', href: '/seller/listings' },
  { label: 'New listing', href: '/seller/listings#create-listing' },
  { label: 'Orders', href: '/seller/orders' },
  { label: 'Payouts', href: '/account#payout-title' },
  { label: 'Profile', href: '/account' },
]

const ADMIN_GROUPS = [
  {
    label: 'Review',
    links: [
      { label: 'Seller applications', href: '/admin/seller-applications', permission: 'seller_application.approve' },
      { label: 'Listing review', href: '/admin/listing-review', permission: 'listing.review' },
    ],
  },
  {
    label: 'Support',
    links: [
      { label: 'Messages', href: '/admin/messages', permission: 'message.send' },
    ],
  },
  {
    label: 'Orders & money',
    links: [
      { label: 'Orders', href: '/admin/orders', permission: 'order.view_admin' },
      { label: 'Exceptions', href: '/admin/exceptions', permission: 'order.resolve_exception' },
      { label: 'Disputes', href: '/admin/disputes', permission: 'dispute.review' },
      { label: 'Refunds', href: '/admin/refunds', permission: 'refund.view' },
      { label: 'Returns', href: '/admin/returns', permission: 'refund.decide' },
      { label: 'Chargebacks', href: '/admin/chargebacks', permission: 'refund.decide' },
      { label: 'Sales report', href: '/admin/reports/sales', permission: 'payout.review' },
      { label: 'Ready to pay', href: '/admin/ready-to-pay', permission: 'payout.record' },
      { label: 'Seller payouts', href: '/admin/seller-payouts', permission: 'payout.review' },
      { label: 'Held funds', href: '/admin/held-funds', permission: 'payout.force_release' },
      { label: 'Payout settings', href: '/admin/payout-settings', permission: 'payout.review' },
    ],
  },
  {
    label: 'Catalog',
    links: [
      { label: 'Categories & sizes', href: '/admin/catalog', permission: 'catalog.manage' },
      { label: 'Delivery cities', href: '/admin/delivery-cities', permission: 'delivery_city.configure' },
    ],
  },
  {
    label: 'Trust',
    links: [
      { label: 'Reviews', href: '/admin/reviews', permission: 'review.queue' },
      { label: 'Consistency', href: '/admin/consistency', permission: 'operations.view' },
    ],
  },
  {
    label: 'My account',
    links: [
      { label: 'Profile', href: '/account' },
      { label: 'Password', href: '/account#password' },
      { label: 'Authenticator', href: '/account#authenticator-title' },
    ],
  },
]

const PUBLIC_AUTH_ROUTES = new Set(['/login', '/register', '/forgot-password', '/reset-password', '/verify-email'])
const PUBLIC_STATIC_ROUTES = new Set(['/about', '/how-it-works', '/terms', '/privacy', '/help', '/contact'])
const STAFF_HIDDEN_NAVIGATION_ROUTES = new Set(['/favorites', '/inbox', '/notifications', '/orders'])

export function isPublicRoute(path) {
  return path === '/' || path === '/search' || path === '/categories' ||
    path.startsWith('/category/') || path.startsWith('/listing/') ||
    PUBLIC_AUTH_ROUTES.has(path) || PUBLIC_STATIC_ROUTES.has(path)
}

function permissionsFor(role, permissions) {
  if (Array.isArray(permissions)) return new Set(permissions)
  if (role === 'admin') return null
  if (role === 'moderator') {
    return new Set(['listing.review', 'seller_application.approve', 'seller_application.reject', 'dispute.review', 'review.queue'])
  }
  return new Set()
}

function canUse(permissionSet, permission) {
  return permissionSet === null || permissionSet.has(permission)
}

function groupsFor(role, permissionSet) {
  if (role === 'moderator') {
    return [
      {
        label: 'Review',
        links: [{ label: 'Listing review', href: '/admin/listing-review', permission: 'listing.review' }]
          .filter((link) => canUse(permissionSet, link.permission)),
      },
      {
        label: 'My account',
        links: [
          { label: 'Profile', href: '/account' },
          { label: 'Password', href: '/account#password' },
          { label: 'Authenticator', href: '/account#authenticator-title' },
        ],
      },
    ].filter((group) => group.links.length)
  }
  if (role !== 'admin') return []
  return ADMIN_GROUPS.map((group) => ({
    ...group,
    links: group.links.filter((link) => !link.permission || canUse(permissionSet, link.permission)),
  })).filter((group) => group.links.length)
}

export function navigationFor({ authenticated = false, role = null, permissions } = {}) {
  if (!authenticated) {
    return {
      headerLinks: [...PUBLIC, { label: 'Sell with us', href: '/sell' }, { label: 'Sign in', href: '/login' }],
      footerLinks: [...PUBLIC, { label: 'How it works', href: '/how-it-works' }, { label: 'Help', href: '/help' }, { label: 'Sign in', href: '/login' }],
      profileMenu: [],
      areaLinks: [],
      bottomBarItems: [
        { label: 'Home', href: '/' },
        { label: 'Search', href: '/search' },
        { label: 'Account', href: '/login' },
      ],
      sellerBottomItems: [],
      sellerMoreItems: [],
    }
  }

  const permissionSet = permissionsFor(role, permissions)
  const isStaff = role === 'admin' || role === 'moderator'
  const headerLinks = role === 'buyer'
    ? [...PUBLIC.slice(0, 1), { label: 'Favorites', href: '/favorites' }, { label: 'My orders', href: '/orders' }, { label: 'Inbox', href: '/inbox' }, { label: 'Notifications', href: '/notifications' }, { label: 'Sell with us', href: '/sell' }]
    : role === 'seller'
      ? [...PUBLIC.slice(0, 1), { label: 'Favorites', href: '/favorites' }, { label: 'My orders', href: '/orders' }, { label: 'Inbox', href: '/inbox' }, { label: 'Notifications', href: '/notifications' }, { label: 'Seller dashboard', href: '/seller' }]
      : PUBLIC.slice(0, 1)

  const profileMenu = [{ label: 'Profile', href: '/account' }]
  if (role !== 'moderator') profileMenu.push({ label: 'Orders', href: '/orders' })
  if (role === 'seller' || role === 'admin') profileMenu.push({ label: 'Seller dashboard', href: '/seller' })
  if (isStaff) {
    const firstAdminLink = groupsFor(role, permissionSet).flatMap((group) => group.links)
      .find((link) => link.href.startsWith('/admin/'))
    if (firstAdminLink) profileMenu.push({
      label: role === 'admin' ? 'Admin' : 'Moderation',
      href: firstAdminLink.href,
    })
  }
  if (!['buyer', 'seller', 'admin', 'moderator'].includes(role)) {
    return {
      headerLinks: PUBLIC.slice(0, 1),
      footerLinks: [...PUBLIC, { label: 'How it works', href: '/how-it-works' }, { label: 'Help', href: '/help' }],
      profileMenu: [{ label: 'Sign out', action: 'signout' }],
      areaLinks: [],
      adminGroups: [],
      bottomBarItems: [
        { label: 'Home', href: '/' },
        { label: 'Search', href: '/search' },
        { label: 'Account', href: '/account' },
      ],
    }
  }
  profileMenu.push({ label: 'Sign out', action: 'signout' })

  const sellerBottomItems = role === 'seller' || role === 'admin'
    ? [
        ...SELLER_AREA.filter((item) => item.label === 'Overview'),
        ...SELLER_AREA.filter((item) => item.label === 'Listings'),
        ...SELLER_AREA.filter((item) => item.label === 'Orders'),
        { label: 'More', action: 'more' },
      ]
    : []
  const sellerMoreItems = role === 'seller' || role === 'admin'
    ? [
        ...SELLER_AREA.filter((item) => item.label === 'New listing'),
        ...SELLER_AREA.filter((item) => item.label === 'Payouts'),
        ...SELLER_AREA.filter((item) => item.label === 'Profile'),
        { label: 'Shop as a buyer', href: '/' },
      ]
    : []

  return {
    headerLinks,
    footerLinks: [...PUBLIC, { label: 'How it works', href: '/how-it-works' }, { label: 'Help', href: '/help' }],
    profileMenu,
    areaLinks: role === 'seller' || role === 'admin' ? SELLER_AREA : [],
    adminGroups: groupsFor(role, permissionSet),
    bottomBarItems: [
      { label: 'Home', href: '/' },
      { label: 'Search', href: '/search' },
      ...(['buyer', 'seller', 'admin'].includes(role) ? [{ label: 'Saved', href: '/favorites' }] : []),
      { label: 'Account', href: '/account' },
    ],
    sellerBottomItems,
    sellerMoreItems,
  }
}

export function canAccess(path, user) {
  const role = user?.role
  const permissions = permissionsFor(role, user?.permissions)
  const knownRole = ['buyer', 'seller', 'admin', 'moderator'].includes(role)
  if (path === '/admin' || path.startsWith('/admin/')) {
    if (path === '/admin/listing-review') return canUse(permissions, 'listing.review') && (role === 'admin' || role === 'moderator')
    if (path === '/admin/seller-applications') return role === 'admin' && canUse(permissions, 'seller_application.approve')
    if (path === '/admin/catalog') return role === 'admin' && canUse(permissions, 'catalog.manage')
    if (role !== 'admin') return false
    if (path === '/admin') return groupsFor(role, permissionsFor(role, user?.permissions)).some((group) => group.label !== 'My account')
    const route = ADMIN_GROUPS.flatMap((group) => group.links).find((link) => link.href === path)
    if (route) return canUse(permissions, route.permission)
    const detailRoute = ADMIN_GROUPS.flatMap((group) => group.links).find((link) => path.startsWith(`${link.href}/`))
    if (detailRoute) return canUse(permissions, detailRoute.permission)
    return path === '/admin/refunds/request'
  }
  if (path === '/moderation') return canUse(permissions, 'listing.review') && (role === 'admin' || role === 'moderator')
  if (path === '/account' || path.startsWith('/account#')) return knownRole
  if (role === 'moderator' && (
    path === '/favorites' || path === '/inbox' || path.startsWith('/inbox/') ||
    path === '/notifications' || path === '/orders' || path.startsWith('/orders/')
  )) return false
  if (path === '/favorites' || path === '/inbox' || path.startsWith('/inbox/') || path === '/notifications' || path === '/orders' || path.startsWith('/orders/')) return Boolean(role)
  if (path === '/seller/listings') return role === 'buyer' || role === 'seller' || role === 'admin' || role === 'moderator'
  if (path.startsWith('/seller/')) return role === 'seller' || role === 'admin'
  if (path === '/seller') return role === 'seller' || role === 'admin'
  if (path === '/sell/become-a-seller') return role === 'buyer'
  return true
}

export function accessibleNavigationItems(items, user) {
  const isStaff = user?.role === 'admin' || user?.role === 'moderator'
  return items.filter((item) => {
    if (!item.href) return true
    const route = item.href.split(/[?#]/, 1)[0]
    if (isStaff && STAFF_HIDDEN_NAVIGATION_ROUTES.has(route)) return false
    return canAccess(item.href, user)
  })
}

export function mobileMenuReducer(isOpen, action) {
  if (action.type === 'toggle') return !isOpen
  if (action.type === 'open') return true
  if (['close', 'escape', 'outside', 'route-change'].includes(action.type)) return false
  return isOpen
}
