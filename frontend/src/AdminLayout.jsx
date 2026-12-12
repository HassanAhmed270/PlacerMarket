import { useState } from 'react'
import { navigationFor } from './lib/navigation.js'

export default function AdminLayout({ children, onLogout, role, path }) {
  const [logoutPending, setLogoutPending] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const groups = navigationFor({ authenticated: true, role }).adminGroups

  async function logout() {
    setLogoutPending(true)
    try {
      await onLogout()
    } finally {
      setLogoutPending(false)
    }
  }

  return (
    <div className="admin-screen admin-shell">
      <header className="admin-header">
        <a className="admin-brand" href={role === 'moderator' ? '/admin/listing-review' : '/admin/orders'}>Poshaak Admin</a>
        <button
          className="admin-menu-toggle"
          type="button"
          aria-expanded={menuOpen}
          aria-controls="admin-sidebar"
          onClick={() => setMenuOpen((open) => !open)}
        >{menuOpen ? 'Close menu' : 'Menu'}</button>
        <button className="admin-text-button admin-logout" type="button" onClick={logout} disabled={logoutPending}>
          {logoutPending ? 'Signing out…' : 'Logout'}
        </button>
      </header>
      <aside id="admin-sidebar" className={`admin-sidebar${menuOpen ? ' is-open' : ''}`}>
        <nav aria-label="Admin navigation">
          {groups.map((group) => <section key={group.label} className="admin-nav-group" aria-labelledby={`admin-nav-${group.label.replaceAll(' ', '-').toLowerCase()}`}>
            <h2 id={`admin-nav-${group.label.replaceAll(' ', '-').toLowerCase()}`}>{group.label}</h2>
            {group.links.map((link) => <a
              key={link.href}
              href={link.href}
              aria-current={path === link.href.split('#')[0] ? 'page' : undefined}
              onClick={() => setMenuOpen(false)}
            >{link.label}</a>)}
          </section>)}
        </nav>
      </aside>
      <main className="admin-content">{children}</main>
    </div>
  )
}
