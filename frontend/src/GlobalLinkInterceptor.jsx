import { useEffect } from 'react'
import { shouldIntercept } from './lib/clientNavigation.js'

export function GlobalLinkInterceptor() {
  useEffect(() => {
    function onDocumentClick(event) {
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!shouldIntercept(event, anchor, window.location.origin)) return

      event.preventDefault()
      const destination = new URL(anchor.href, window.location.href)
      if (destination.href !== window.location.href) {
        window.history.pushState({}, '', destination.href)
        window.dispatchEvent(new PopStateEvent('popstate'))
      }
      window.requestAnimationFrame(() => {
        if (destination.hash) {
          let targetId
          try { targetId = decodeURIComponent(destination.hash.slice(1)) } catch { targetId = '' }
          const target = targetId ? document.getElementById(targetId) : null
          if (target) {
            target.scrollIntoView()
            return
          }
        }
        window.scrollTo(0, 0)
      })
    }

    document.addEventListener('click', onDocumentClick)
    return () => document.removeEventListener('click', onDocumentClick)
  }, [])

  return null
}
