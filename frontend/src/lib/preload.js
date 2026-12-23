const routePreloaders = {
  search: () => import('../SearchPage.jsx'),
  listing: () => import('../PublicListingDetail.jsx'),
  category: () => import('../CategoryPage.jsx'),
  checkout: () => import('../CheckoutPage.jsx'),
}

export function routePreloadKey(path) {
  if (path === '/search') return 'search'
  if (/^\/listing\/[^/]+$/.test(path)) return 'listing'
  if (path === '/categories' || path.startsWith('/category/')) return 'category'
  if (/^\/checkout\/[^/]+$/.test(path) && path !== '/checkout/soon') return 'checkout'
  return null
}

export function preloadRoute(path) {
  const key = routePreloadKey(path)
  return key ? routePreloaders[key]() : Promise.resolve()
}

export function preloadCommonRoutes() {
  return Promise.all(Object.values(routePreloaders).map((load) => load()))
}
