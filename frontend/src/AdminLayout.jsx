import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './lib/api.js'
import { adminErrorMessage, maskAdminEmail, maskAdminPhone } from './lib/admin.js'
import { canAccess, navigationFor } from './lib/navigation.js'
import { currentPageLabel, mobileBarItems, pathMatchesLink } from './lib/adminShell.js'

function groupId(label) {
  return `admin-nav-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
}

export function AdminContactDisclosure(props) {
  const contextKey = JSON.stringify(Object.entries(props.context || {}).sort(([left], [right]) => left.localeCompare(right)))
  return <AdminContactDisclosureState key={`${props.userId}:${contextKey}`} {...props} />
}

function AdminContactDisclosureState({
  userId,
  displayName,
  emailMasked,
  phoneMasked,
  context,
  canReveal = true,
}) {
  const [contact, setContact] = useState(null)
  const [maskedContact, setMaskedContact] = useState({
    email: emailMasked || 'No email on file',
    phone: phoneMasked || 'Not provided',
  })
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const hideTimer = useRef(null)

  useEffect(() => () => window.clearTimeout(hideTimer.current), [])

  async function reveal() {
    if (!canReveal || !userId || pending) return
    setPending(true)
    setError('')
    setNotice('')
    try {
      const result = await api.revealAdminUserContact(userId, context)
      if (!result || result.userId !== userId ||
          typeof result.displayName !== 'string' ||
          (result.email !== null && typeof result.email !== 'string') ||
          (result.phone !== null && typeof result.phone !== 'string')) {
        throw new Error('The contact response could not be verified.')
      }
      const visibleContact = {
        userId: result.userId,
        displayName: result.displayName,
        email: result.email,
        phone: result.phone,
      }
      setMaskedContact({
        email: maskAdminEmail(visibleContact.email),
        phone: maskAdminPhone(visibleContact.phone),
      })
      setContact(visibleContact)
      window.clearTimeout(hideTimer.current)
      hideTimer.current = window.setTimeout(() => {
        setContact(null)
        setNotice('')
      }, 120_000)
    } catch (cause) {
      setError(adminErrorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  function hide() {
    window.clearTimeout(hideTimer.current)
    setContact(null)
    setNotice('')
  }

  async function copy(value, label) {
    try {
      await navigator.clipboard.writeText(value)
      setNotice(`${label} copied.`)
      setError('')
    } catch {
      setError(`Could not copy the ${label.toLowerCase()}.`)
    }
  }

  const email = contact?.email || null
  const phone = contact?.phone || null

  return (
    <div className="admin-contact-reveal">
      <strong>{contact?.displayName || displayName || 'User'}</strong>
      <dl className="admin-contact-fields">
        <div>
          <dt>Email</dt>
          <dd>
            <span>{contact ? email || 'No email on file' : maskedContact.email}</span>
            {contact && email && <span className="admin-contact-actions">
              <button className="admin-button" type="button" onClick={() => copy(email, 'Email')}>Copy email</button>
              <a className="admin-button" href={`mailto:${encodeURIComponent(email)}`}>Email</a>
            </span>}
          </dd>
        </div>
        <div>
          <dt>Phone</dt>
          <dd>
            <span>{contact ? phone || 'No phone on file' : maskedContact.phone}</span>
            {contact && phone && <span className="admin-contact-actions">
              <button className="admin-button" type="button" onClick={() => copy(phone, 'Phone')}>Copy phone</button>
              <a className="admin-button" href={`tel:${encodeURIComponent(phone)}`}>Call</a>
            </span>}
          </dd>
        </div>
      </dl>
      {canReveal && !contact && (
        <button className="admin-button" type="button" onClick={reveal} disabled={pending || !userId}>
          {pending ? 'Revealing…' : 'Show contact'}
        </button>
      )}
      {contact && <>
        <p className="admin-payout-reveal-note">Use only for Poshaak support. Access is logged.</p>
        <button className="admin-button" type="button" onClick={hide}>Hide contact</button>
      </>}
      {error && <p className="admin-error" role="alert">{error}</p>}
      {notice && <p className="admin-notice" role="status">{notice}</p>}
    </div>
  )
}

export default function AdminLayout({ children, onLogout, role, path }) {
  const [logoutPending, setLogoutPending] = useState(false)
  const [menuState, setMenuState] = useState(() => ({ isOpen: false, path }))
  const menuOpen = menuState.isOpen && menuState.path === path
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
  const activeNavigationGroup = groups.find((group) =>
    group.links.some((link) => pathMatchesLink(path, link.href))
  )?.label
  const quickLinks = mobileBarItems(groups, (href) => canAccess(href, { role }))
  const brandHref = role === 'moderator' ? '/admin/listing-review' : '/admin'

  const [groupState, setGroupState] = useState(() => ({
    activeNavigationGroup,
    openGroups: new Set(activeNavigationGroup ? [activeNavigationGroup] : []),
  }))
  const openGroups = groupState.activeNavigationGroup === activeNavigationGroup
    ? groupState.openGroups
    : new Set(activeNavigationGroup ? [activeNavigationGroup] : [])

  const setMenuOpen = useCallback((isOpen) => {
    setMenuState({ isOpen, path })
  }, [path])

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
      )].filter((element) => !element.closest('[hidden]'))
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
  }, [menuOpen, setMenuOpen])

  async function logout() {
    setLogoutPending(true)
    try {
      await onLogout()
    } finally {
      setLogoutPending(false)
    }
  }

  function toggleGroup(label) {
    const current = groupState.activeNavigationGroup === activeNavigationGroup
      ? groupState.openGroups
      : new Set(activeNavigationGroup ? [activeNavigationGroup] : [])
    const next = new Set(current)
    if (next.has(label)) next.delete(label)
    else next.add(label)
    setGroupState({ activeNavigationGroup, openGroups: next })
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
    const expanded = openGroups.has(group.label)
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
          <h2>
            <button
              className="admin-nav-group-toggle"
              type="button"
              aria-expanded={openGroups.has('My account')}
              aria-controls="admin-nav-my-account-links"
              onClick={() => toggleGroup('My account')}
            >My account</button>
          </h2>
          <div id="admin-nav-my-account-links" className="admin-nav-group-links" hidden={!openGroups.has('My account')}>
            {accountLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                aria-current={path === link.href.split('#')[0] ? 'page' : undefined}
                onClick={() => setMenuOpen(false)}
              >{link.label}</a>
            ))}
            <button className="admin-text-button admin-sidebar-logout" type="button" onClick={logout} disabled={logoutPending}>
              {logoutPending ? 'Signing out…' : 'Logout'}
            </button>
          </div>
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
