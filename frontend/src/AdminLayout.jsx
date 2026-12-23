import { useEffect, useRef, useState } from 'react'
import { canAccess, navigationFor } from './lib/navigation.js'
import { currentPageLabel, mobileBarItems } from './lib/adminShell.js'

function pathMatchesLink(path, href) {
  return path === href || path.startsWith(`${href}/`)
}

function groupId(label) {
  return `admin-nav-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
}

export default function AdminLayout({ children, onLogout, role, path }) {
  const [logoutPending, setLogoutPending] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuTriggerRef = useRef(null)
  const drawerRef = useRef(null)
  const groups = navigationFor({ authenticated: true, role }).adminGroups
    .map((group) => ({
      ...group,
      links: group.links.filter((link) => canAccess(link.href, { role })),
    }))
    .filter((group) => group.links.length > 0)
  const navigationGroups = groups.filter((group) => group.label !== 'My account')
  const accountLinks = groups.find((group) => group.label === 'My account')?.links || []
  const pageLabel = currentPageLabel(groups, path)
  const activeNavigationGroup = navigationGroups.find((group) =>
    group.links.some((link) => pathMatchesLink(path, link.href))
  )?.label
  const quickLinks = mobileBarItems(groups, (href) => canAccess(href, { role }))
  const brandHref = role === 'moderator' ? '/admin/listing-review' : '/admin'

  const [openGroups, setOpenGroups] = useState(() => new Set())

  useEffect(() => {
    if (!menuOpen) return undefined
    const drawer = drawerRef.current
    const menuTrigger = menuTriggerRef.current
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    drawer?.querySelector('a, button')?.focus()

    function trapDrawerFocus(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setMenuOpen(false)
        return
      }
      if (event.key !== 'Tab') return
      const focusable = [...drawer.querySelectorAll(
        'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      )]
      if (!focusable.length) {
        event.preventDefault()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', trapDrawerFocus)
    return () => {
      document.removeEventListener('keydown', trapDrawerFocus)
      document.body.style.overflow = previousOverflow
      menuTrigger?.focus()
    }
  }, [menuOpen])

  async function logout() {
    setLogoutPending(true)
    try {
      await onLogout()
    } finally {
      setLogoutPending(false)
    }
  }

  function toggleGroup(label) {
    if (window.matchMedia('(max-width: 1023px)').matches) return
    setOpenGroups((current) => {
      const next = new Set(current)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })
  }

  function toggleMenu(event) {
    if (menuOpen) {
      setMenuOpen(false)
      return
    }
    menuTriggerRef.current = event.currentTarget
    setMenuOpen(true)
  }

  function openMenu(event) {
    menuTriggerRef.current = event.currentTarget
    setMenuOpen(true)
  }

  function renderGroup(group) {
    const id = groupId(group.label)
    const expanded = menuOpen || activeNavigationGroup === group.label || openGroups.has(group.label)
    return (
      <section key={group.label} className="admin-nav-group">
        <h2>
          <button
            className="admin-nav-group-toggle"
            type="button"
            aria-expanded={expanded}
            aria-controls={`${id}-links`}
            onClick={() => toggleGroup(group.label)}
          >{group.label}</button>
        </h2>
        <div id={`${id}-links`} className="admin-nav-group-links" hidden={!expanded}>
          {group.links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              aria-current={pathMatchesLink(path, link.href) ? 'page' : undefined}
              onClick={() => setMenuOpen(false)}
            >{link.label}</a>
          ))}
        </div>
      </section>
    )
  }

  return (
    <div className="admin-screen admin-shell">
      <header className="admin-mobile-header">
        <a className="admin-brand" href={brandHref}>Poshaak Admin</a>
        <p className="admin-mobile-page-label">{pageLabel}</p>
        <button
          className="admin-menu-toggle"
          type="button"
          aria-expanded={menuOpen}
          aria-controls="admin-sidebar"
          onClick={toggleMenu}
        >{menuOpen ? 'Close menu' : 'Menu'}</button>
      </header>

      {menuOpen && <button
        className="admin-sidebar-backdrop"
        type="button"
        aria-label="Close admin menu"
        onClick={() => setMenuOpen(false)}
      />}

      <aside
        id="admin-sidebar"
        ref={drawerRef}
        className={`admin-sidebar${menuOpen ? ' is-open' : ''}`}
        role={menuOpen ? 'dialog' : undefined}
        aria-modal={menuOpen ? 'true' : undefined}
        aria-labelledby="admin-sidebar-title"
      >
        <div className="admin-sidebar-brand">
          <a id="admin-sidebar-title" className="admin-brand" href={brandHref}>Poshaak Admin</a>
          <span className="admin-role-chip">{role === 'moderator' ? 'Moderator' : 'Admin'}</span>
        </div>
        <nav aria-label="Admin navigation">
          {navigationGroups.map(renderGroup)}
        </nav>
        <div className="admin-sidebar-account">
          <h2>My account</h2>
          <div className="admin-nav-group-links">
            {accountLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                aria-current={path === link.href.split('#')[0] ? 'page' : undefined}
                onClick={() => setMenuOpen(false)}
              >{link.label}</a>
            ))}
          </div>
          <button className="admin-text-button admin-sidebar-logout" type="button" onClick={logout} disabled={logoutPending}>
            {logoutPending ? 'Signing out…' : 'Logout'}
          </button>
        </div>
      </aside>

      <div className="admin-main-column">
        <header className="admin-page-header"><p>{pageLabel}</p></header>
        <main className="admin-content">{children}</main>
      </div>

      <nav className="admin-bottom-bar" aria-label="Admin quick navigation">
        {quickLinks.map((item) => item.action === 'menu'
          ? <button
            key={item.label}
            type="button"
            aria-expanded={menuOpen}
            aria-controls="admin-sidebar"
            onClick={openMenu}
          >{item.label}</button>
          : <a
            key={item.href}
            href={item.href}
            aria-current={pathMatchesLink(path, item.href) ? 'page' : undefined}
          >{item.label}</a>)}
      </nav>
    </div>
  )
}
