export function shouldIntercept(event, anchor, origin) {
  if (!event || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
      !anchor || typeof anchor.getAttribute !== 'function') return false

  if (anchor.hasAttribute('target') || anchor.hasAttribute('download') || anchor.hasAttribute('data-native-link')) return false
  if ((anchor.getAttribute('rel') || '').split(/\s+/).some((value) => value.toLowerCase() === 'external')) return false

  try {
    const currentOrigin = new URL(origin).origin
    const destination = new URL(anchor.href || anchor.getAttribute('href'), currentOrigin)
    return destination.origin === currentOrigin && !/^\/api(?:\/|$)/.test(destination.pathname)
  } catch {
    return false
  }
}
