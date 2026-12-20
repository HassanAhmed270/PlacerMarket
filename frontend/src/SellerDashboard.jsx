import { useEffect, useState } from 'react'
import { api } from './lib/api.js'
import { navigationFor } from './lib/navigation.js'
import { getSellerChecklist } from './lib/sellerAccess.js'
import { formatSellerPrice, sellerStatusLabel, summarizeSellerListings } from './lib/sellerDashboard.js'

export function SellerAreaShell({ children, user, path }) {
  const links = navigationFor({ authenticated: true, role: user?.role, permissions: user?.permissions }).areaLinks
  return <div className="seller-area-shell">
    <aside className="seller-area-sidebar">
      <p className="eyebrow">Seller workspace</p>
      <nav aria-label="Seller workspace navigation">
        {links.map((link) => <a key={link.href} href={link.href} aria-current={path === link.href.split('#')[0] ? 'page' : undefined}>{link.label}</a>)}
      </nav>
    </aside>
    <div className="seller-area-content">{children}</div>
  </div>
}

export function SellEntry({ user }) {
  useEffect(() => {
    if (user?.role === 'seller' || user?.role === 'admin') {
      window.location.replace('/seller')
    } else if (user?.role === 'moderator') {
      window.location.replace('/admin/listing-review')
    } else if (user?.role === 'buyer') {
      window.location.replace('/sell/become-a-seller')
    }
  }, [user])

  if (!user) return <main className="sell-entry">
    <p className="eyebrow">Sell with us</p>
    <h1>Sign in to get started</h1>
    <p>Sign in or create an account to see the steps to become a seller.</p>
    <a className="button button-primary" href={`/login?${new URLSearchParams({ returnTo: '/sell' })}`}>Sign in</a>
  </main>
  return <main className="route-loading" role="status">Opening your seller workspace…</main>
}

export function BecomeSellerPage({ user }) {
  const [application, setApplication] = useState(null)
  const [state, setState] = useState('loading')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true
    api.getSellerApplication().then((result) => {
      if (!active) return
      setApplication(result)
      setState('ready')
    }).catch((cause) => {
      if (!active) return
      setError(cause.payload?.error || cause.message || 'We could not load your seller application.')
      setState('error')
    })
    return () => { active = false }
  }, [retry])

  const status = application?.status || 'none'
  const [email, city] = getSellerChecklist(user, application)
  return <main className="seller-onboarding-page">
    <p className="eyebrow">Sell with us</p>
    <h1>Become a seller</h1>
    <p>Complete these steps to get started:</p>
    <ol className="seller-onboarding-list">
      <li><strong>Email verified</strong>{email.complete ? <p>Complete</p> : <p>Your email is not verified. <a href={email.href}>Verify email</a></p>}</li>
      <li><strong>City selected</strong>{city.complete ? <p>{city.cityName || 'Complete'}</p> : <p><a href={city.href}>Select your city</a></p>}</li>
      <li><strong>Seller application</strong>
        {state === 'loading' && <p role="status">Loading your application…</p>}
        {state === 'error' && <><p className="workspace-error" role="alert">{error}</p><button className="button button-secondary" type="button" onClick={() => { setState('loading'); setRetry((value) => value + 1) }}>Retry</button></>}
        {state === 'ready' && <p>{status === 'pending' ? 'Your application is pending review.' : status === 'approved' ? 'Your application is approved.' : status === 'rejected' ? `Your application was rejected.${application.rejection_reason ? ` ${application.rejection_reason}` : ''}` : 'No application has been submitted.'}</p>}
      </li>
    </ol>
    <a className="button button-primary" href="/account#seller-application">Open seller application</a>
  </main>
}

export default function SellerDashboard() {
  const [listings, setListings] = useState([])
  const [state, setState] = useState('loading')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.getMyListings().then((result) => {
      if (!active) return
      setListings(result)
      setState('ready')
    }).catch((cause) => {
      if (!active) return
      setError(cause.payload?.error || cause.message || 'We could not load your listings.')
      setState('error')
    })
    return () => { active = false }
  }, [])

  const summary = summarizeSellerListings(listings)
  return <section className="seller-dashboard">
    <p className="eyebrow">Seller overview</p>
    <h1>Your seller dashboard</h1>
    {state === 'loading' && <p role="status">Loading your listings…</p>}
    {state === 'error' && <p className="workspace-error" role="alert">{error}</p>}
    {state === 'ready' && <>
      <div className="seller-summary-grid">
        <article><strong>{summary.draft}</strong><span>Draft</span></article>
        <article><strong>{summary.pending}</strong><span>Pending review</span></article>
        <article><strong>{summary.live}</strong><span>Live</span></article>
        <article><strong>{summary.sold}</strong><span>Sold</span></article>
      </div>
      {summary.pending > 0 && <p className="form-hint">{summary.pending} {summary.pending === 1 ? 'listing is' : 'listings are'} waiting for review.</p>}
      {summary.draft > 0 && <p className="form-hint">You have {summary.draft} draft {summary.draft === 1 ? 'listing' : 'listings'} to complete.</p>}
      <a className="button button-primary" href="/seller/listings#create-listing">Create listing</a>
      {listings.length > 0 && <div className="seller-dashboard-list">
        <h2>Recent listings</h2>
        {listings.slice(0, 5).map((listing) => <article className="seller-dashboard-listing" key={listing.id}>
          <div><h3>{listing.title}</h3><span className={`seller-status seller-status-${listing.status}`}>{sellerStatusLabel(listing.status)}</span></div>
          <p>{formatSellerPrice(listing.asking_price)}</p>
          <a href={listing.status === 'draft' ? `/seller/listings?draft=${encodeURIComponent(listing.id)}#edit-draft` : '/seller/listings'}>{listing.status === 'draft' ? 'Continue listing' : listing.published_at ? 'View listing' : 'Open listings'}</a>
        </article>)}
      </div>}
    </>}
  </section>
}
