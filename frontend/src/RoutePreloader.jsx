import { useEffect } from 'react'
import { preloadCommonRoutes, preloadRoute } from './lib/preload.js'

export function RoutePreloader() {
  useEffect(() => {
    let idleHandle
    let timeoutHandle
    const preload = () => {
      preloadCommonRoutes().catch((error) => console.error('Could not preload public route chunks', error))
    }
    if (typeof window.requestIdleCallback === 'function') {
      idleHandle = window.requestIdleCallback(preload, { timeout: 2000 })
    } else {
      timeoutHandle = window.setTimeout(preload, 250)
    }
    return () => {
      if (idleHandle !== undefined && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleHandle)
      if (timeoutHandle !== undefined) window.clearTimeout(timeoutHandle)
    }
  }, [])

  useEffect(() => {
    function onPreloadHint(event) {
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!anchor) return
      const destination = new URL(anchor.href, window.location.href)
      if (destination.origin === window.location.origin) {
        preloadRoute(destination.pathname).catch((error) => console.error('Could not preload route chunk', error))
      }
    }
    document.addEventListener('pointerover', onPreloadHint)
    document.addEventListener('focusin', onPreloadHint)
    document.addEventListener('touchstart', onPreloadHint, { passive: true })
    return () => {
      document.removeEventListener('pointerover', onPreloadHint)
      document.removeEventListener('focusin', onPreloadHint)
      document.removeEventListener('touchstart', onPreloadHint)
    }
  }, [])

  return null
}
