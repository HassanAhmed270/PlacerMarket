import { resolveApiBaseUrl } from './api.js'

export const RUM_ROUTE_PATTERNS = Object.freeze([
  '/',
  '/search',
  '/categories',
  '/category/:id',
  '/checkout/soon',
  '/login',
  '/listing/:id',
])

export function rumRoutePattern(pathname) {
  if (typeof pathname !== 'string' || pathname.includes('?') || pathname.includes('#')) return null
  if (pathname === '/' || pathname === '/search' || pathname === '/categories' ||
      pathname === '/checkout/soon' || pathname === '/login') return pathname
  if (/^\/category\/[^/]+$/.test(pathname)) return '/category/:id'
  if (/^\/listing\/[^/]+$/.test(pathname)) return '/listing/:id'
  return null
}

export function createWebVitalsReporter({
  production = Boolean(import.meta.env?.PROD),
  location = globalThis.location,
  fetchImpl = globalThis.fetch,
  PerformanceObserverImpl = globalThis.PerformanceObserver,
  documentRef = globalThis.document,
  windowRef = globalThis.window,
} = {}) {
  const reported = new Set()
  if (!production) return { start() {}, report() {} }

  let clsValue = 0
  let inpValue = null
  let fidValue = null
  let lcpValue = null
  let fcpValue = null
  let ttfbValue = null

  function observe(type, onEntry) {
    if (!PerformanceObserverImpl) return
    try {
      const observer = new PerformanceObserverImpl((list) => {
        for (const entry of list.getEntries()) onEntry(entry)
      })
      observer.observe({ type, buffered: true })
    } catch {
      // Unsupported observers are ignored.
    }
  }

  function report(metric, value) {
    if (reported.has(metric) || !Number.isFinite(value) || value < 0) return
    const route = rumRoutePattern(location?.pathname || '/')
    if (!route) return
    reported.add(metric)
    try {
      Promise.resolve(fetchImpl(`${resolveApiBaseUrl().replace(/\/+$/, '')}/rum`, {
        method: 'POST',
        keepalive: true,
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ metric, value, route }),
      })).catch(() => {})
    } catch {
      // Never throw into the UI.
    }
  }

  function flush() {
    if (lcpValue !== null) report('LCP', lcpValue)
    if (clsValue > 0) report('CLS', clsValue)
    report('INP', inpValue)
    if (inpValue === null && fidValue !== null) report('FID', fidValue)
    if (fcpValue !== null) report('FCP', fcpValue)
    if (ttfbValue !== null) report('TTFB', ttfbValue)
  }

  function start() {
    observe('largest-contentful-paint', (entry) => { lcpValue = entry.startTime })
    observe('layout-shift', (entry) => {
      if (!entry.hadRecentInput) clsValue += entry.value || 0
    })
    observe('event', (entry) => {
      if (entry.name === 'input' || entry.name === 'click') {
        inpValue = inpValue === null ? entry.duration : Math.max(inpValue, entry.duration)
      }
    })
    observe('first-input', (entry) => {
      fidValue = entry.processingStart - entry.startTime
    })
    observe('paint', (entry) => {
      if (entry.name === 'first-contentful-paint') fcpValue = entry.startTime
    })
    try {
      const navigation = windowRef?.performance?.getEntriesByType?.('navigation')?.[0]
      if (navigation) ttfbValue = navigation.responseStart
    } catch {}

    const onVisibility = () => {
      if (documentRef?.visibilityState === 'hidden') flush()
    }
    documentRef?.addEventListener?.('visibilitychange', onVisibility)
    windowRef?.addEventListener?.('pagehide', flush)
  }

  return { start, report }
}
