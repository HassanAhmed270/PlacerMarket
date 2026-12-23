import { useEffect, useRef, useState } from 'react'
import { navigationFor } from './lib/navigation.js'

function SiteHeader({ user, onSignOut, signOutError, sessionChecking }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false)
  const menuRef = useRef(null)
  const mobileSearchRef = useRef(null)
  const mobileSearchButtonRef = useRef(null)
  const nav = navigationFor({ authenticated: Boolean(user), role: user?.role, permissions: user?.permissions })
  const firstName = user?.fullName?.trim().split(/\s+/)[0] || 'Account'
  const profileItems = nav.profileMenu
  const headerLinks = sessionChecking ? nav.headerLinks.filter((item) => item.href !== '/login') : nav.headerLinks

  useEffect(() => {
    if (!menuOpen) return undefined
    function closeOutside(event) {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false)
    }
    function closeOnEscape(event) {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        menuRef.current?.querySelector('button')?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  useEffect(() => {
    function closeOnRouteChange() { setMobileSearchOpen(false) }
    function closeOnEscape(event) {
      if (event.key === 'Escape' && mobileSearchOpen) {
        setMobileSearchOpen(false)
        mobileSearchButtonRef.current?.focus()
      }
    }
    window.addEventListener('popstate', closeOnRouteChange)
    window.addEventListener('locationchange', closeOnRouteChange)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('popstate', closeOnRouteChange)
      window.removeEventListener('locationchange', closeOnRouteChange)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [mobileSearchOpen])

  useEffect(() => {
    if (mobileSearchOpen) mobileSearchRef.current?.focus()
  }, [mobileSearchOpen])

  function handleMenuKeyDown(event) {
    const items = [...menuRef.current.querySelectorAll('[role="menuitem"]')]
    const index = items.indexOf(document.activeElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      items[(index + direction + items.length) % items.length]?.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      items[0]?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      items[items.length - 1]?.focus()
    }
  }

  return (
    <header className="site-header">
      <a className="wordmark" href="/" aria-label="Poshaak home">
        <span className="wordmark-mark" aria-hidden="true">P</span>
        <span>Poshaak</span>
      </a>
      <button
        className="mobile-header-search"
        type="button"
        ref={mobileSearchButtonRef}
        aria-label={mobileSearchOpen ? 'Close search' : 'Open search'}
        aria-expanded={mobileSearchOpen}
        onClick={() => setMobileSearchOpen((open) => !open)}
      >Search</button>
      {sessionChecking
        ? <span className="mobile-header-account-placeholder" aria-hidden="true" />
        : <a className="mobile-header-account" href={user ? '/account' : '/login'}>{user ? firstName : 'Sign in'}</a>}
      <form className={`site-search${mobileSearchOpen ? ' mobile-search-open' : ''}`} action="/search" role="search">
        <label className="sr-only" htmlFor="site-search">Search the marketplace</label>
        <input ref={mobileSearchRef} id="site-search" name="q" type="search" placeholder="Search clothing, brands…" />
        <button type="submit" aria-label="Search">Search</button>
      </form>
      <nav className="main-nav" aria-label="Main navigation">
        {headerLinks.map((item) => <a key={item.href} className={item.href === '/sell' ? 'nav-sell' : undefined} href={item.href}>{item.label}</a>)}
        {sessionChecking && <span className="main-nav-account-placeholder" aria-hidden="true" />}
        {user && <div className="profile-menu" ref={menuRef}>
          <button
            className="profile-menu-trigger"
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setMenuOpen(true)
                window.setTimeout(() => menuRef.current?.querySelector('[role="menuitem"]')?.focus(), 0)
              }
            }}
          >{firstName}</button>
          {menuOpen && <div className="profile-menu-items" role="menu" onKeyDown={handleMenuKeyDown}>
            {profileItems.map((item) => item.action === 'signout'
              ? <button key={item.action} type="button" role="menuitem" onClick={() => { setMenuOpen(false); onSignOut() }}>{item.label}</button>
              : <a key={item.href} href={item.href} role="menuitem" onClick={() => setMenuOpen(false)}>{item.label}</a>)}
          </div>}
        </div>}
      </nav>
      {signOutError && <p className="site-auth-error" role="alert">{signOutError}</p>}
    </header>
  )
}

function SiteFooter({ user }) {
  const nav = navigationFor({ authenticated: Boolean(user), role: user?.role, permissions: user?.permissions })
  return (
    <footer className="site-footer">
      <a className="wordmark footer-wordmark" href="/" aria-label="Poshaak home">Poshaak</a>
      <nav className="footer-nav" aria-label="Footer navigation">
        {nav.footerLinks.map((item) => <a key={item.href} href={item.href}>{item.label}</a>)}
      </nav>
      <span>Poshaak marketplace</span>
    </footer>
  )
}

export function SiteLayout({ children, user, onSignOut, signOutError, sessionChecking = false }) {
  const nav = navigationFor({ authenticated: Boolean(user), role: user?.role, permissions: user?.permissions })
  const [pathname, setPathname] = useState(window.location.pathname)
  const [sellerMoreOpen, setSellerMoreOpen] = useState(false)
  const moreButtonRef = useRef(null)
  const moreSheetRef = useRef(null)

  useEffect(() => {
    const originalPush = window.history.pushState
    const originalReplace = window.history.replaceState
    window.history.pushState = function (...args) {
      const result = originalPush.apply(this, args)
      window.dispatchEvent(new Event('locationchange'))
      return result
    }
    window.history.replaceState = function (...args) {
      const result = originalReplace.apply(this, args)
      window.dispatchEvent(new Event('locationchange'))
      return result
    }
    const updatePath = () => setPathname(window.location.pathname)
    window.addEventListener('popstate', updatePath)
    window.addEventListener('locationchange', updatePath)
    return () => {
      window.removeEventListener('popstate', updatePath)
      window.removeEventListener('locationchange', updatePath)
      window.history.pushState = originalPush
      window.history.replaceState = originalReplace
    }
  }, [])

  useEffect(() => {
    if (!sellerMoreOpen) return undefined
    const previousOverflow = document.body.style.overflow
    const moreButton = moreButtonRef.current
    document.body.style.overflow = 'hidden'
    moreSheetRef.current?.querySelector('button, a')?.focus()
    function onKeyDown(event) {
      if (event.key === 'Escape') setSellerMoreOpen(false)
      if (event.key === 'Tab' && moreSheetRef.current) {
        const items = [...moreSheetRef.current.querySelectorAll('button, a')]
        const first = items[0]
        const last = items[items.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', onKeyDown)
      moreButton?.focus()
    }
  }, [sellerMoreOpen])

  const hideBottomTabs = pathname.startsWith('/listing/') || pathname === '/listing' ||
    pathname.startsWith('/checkout/')
  const isSellerRoute = pathname === '/seller' || pathname.startsWith('/seller/')
  const sellerRole = user?.role === 'seller' || user?.role === 'admin'
  return (
    <div className="site-shell">
      <SiteHeader user={user} onSignOut={onSignOut} signOutError={signOutError} sessionChecking={sessionChecking} />
      {children}
      <SiteFooter user={user} />
      {isSellerRoute && sellerRole ? (
        <nav className="seller-bottom-bar" aria-label="Seller mobile navigation">
          {nav.sellerBottomItems.map((item) => item.action === 'more'
            ? <button ref={moreButtonRef} type="button" key="more" onClick={() => setSellerMoreOpen(true)}>More</button>
            : <a key={item.href} href={item.href} aria-current={pathname === item.href ? 'page' : undefined}>{item.label}</a>)}
        </nav>
      ) : (
      <nav className="bottom-tab-bar" aria-label="Mobile navigation" hidden={hideBottomTabs}>
        {nav.bottomBarItems.map((item) => (
          sessionChecking && item.label === 'Account'
            ? <span key={item.href} className="bottom-tab-account-placeholder" aria-hidden="true" />
            : <a
              key={item.href}
              href={item.href}
              aria-current={item.href === '/' ? (window.location.pathname === '/' ? 'page' : undefined) : (window.location.pathname === item.href ? 'page' : undefined)}
            >{item.label}</a>
        ))}
      </nav>
      )}
      {sellerMoreOpen && <div className="seller-more-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSellerMoreOpen(false) }}>
        <section ref={moreSheetRef} className="seller-more-sheet" role="dialog" aria-modal="true" aria-labelledby="seller-more-title">
          <header><h2 id="seller-more-title">More</h2><button type="button" aria-label="Close seller menu" onClick={() => setSellerMoreOpen(false)}>×</button></header>
          {nav.sellerMoreItems.map((item) => <a key={item.href} href={item.href}>{item.label}</a>)}
        </section>
      </div>}
    </div>
  )
}
