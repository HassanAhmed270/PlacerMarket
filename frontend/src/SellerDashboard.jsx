import { useEffect, useState } from 'react'
import { api } from './lib/api.js'
import { navigationFor } from './lib/navigation.js'
import { getSellerChecklist } from './lib/sellerAccess.js'
import { formatSellerPrice, sellerStatusLabel, summarizeSellerListings } from './lib/sellerDashboard.js'
import { useToast } from './components/toastContext.js'
import { humanizeError } from './lib/humanizeError.js'
import { attentionListBuilder, maskPayoutLabel } from './lib/sellerShell.js'
import { getSellerOrderAllowedActions } from './lib/orderFlows.js'
import './SellerWorkspace.css'

export function SellerAreaShell({ children, user, path }) {
  const links = navigationFor({ authenticated: true, role: user?.role, permissions: user?.permissions }).areaLinks
  return <div className="seller-area-shell">
    <aside className="seller-area-sidebar">
      <p className="eyebrow">Seller workspace</p>
      <nav aria-label="Seller workspace navigation">
        {links.map((link) => <a key={link.href} href={link.href} aria-current={path === link.href.split('#')[0] ? 'page' : undefined}>{link.label}</a>)}
      </nav>
      <a className="seller-sidebar-shop" href="/">Shop as a buyer</a>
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
      const result = humanizeError(cause, 'seller')
      setError(result.message || result.title)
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

export default function SellerDashboard({ user }) {
  const toast = useToast()
  const [listings, setListings] = useState([])
  const [listingState, setListingState] = useState('loading')
  const [listingError, setListingError] = useState('')
  const [listingRetry, setListingRetry] = useState(0)
  const [payout, setPayout] = useState(null)
  const [payoutState, setPayoutState] = useState('loading')
  const [payoutError, setPayoutError] = useState('')
  const [payoutRetry, setPayoutRetry] = useState(0)
  const [orders, setOrders] = useState([])
  const [orderState, setOrderState] = useState('loading')
  const [orderError, setOrderError] = useState('')
  const [orderRetry, setOrderRetry] = useState(0)

  useEffect(() => {
    let active = true
    api.getMyListings().then((result) => {
      if (!active) return
      setListings(result)
      setListingState('ready')
      setListingError('')
    }).catch((cause) => {
      if (!active) return
      const result = humanizeError(cause, 'seller')
      setListingError(result.message || result.title)
      setListingState('error')
      toast.fromError(cause, 'seller')
    })
    return () => { active = false }
  }, [listingRetry, toast])

  useEffect(() => {
    let active = true
    api.getPayout().then((result) => {
      if (!active) return
      setPayout(result)
      setPayoutState('ready')
      setPayoutError('')
    }).catch((cause) => {
      if (!active) return
      setPayoutError("Payout details unavailable right now")
      setPayoutState('error')
      toast.fromError(cause, 'seller')
    })
    return () => { active = false }
  }, [payoutRetry, toast])

  useEffect(() => {
    let active = true
    api.getSellingOrders({ limit: 20 }).then((result) => {
      if (!active) return
      setOrders(Array.isArray(result.orders) ? result.orders : [])
      setOrderState('ready')
      setOrderError('')
    }).catch((cause) => {
      if (!active) return
      setOrderError("Orders couldn't be loaded right now.")
      setOrderState('error')
      toast.fromError(cause, 'seller')
    })
    return () => { active = false }
  }, [orderRetry, toast])

  const summary = summarizeSellerListings(listings)
  const changesCount = listings.filter((item) => ['rejected', 'unpublished'].includes(item.status)).length
  const orderCount = orders.filter((order) => getSellerOrderAllowedActions(order).length > 0).length
  const attention = attentionListBuilder({ draftCount: summary.draft, changesCount, orderCount })
  const firstName = user?.fullName?.trim().split(/\s+/)[0]
  const heading = firstName ? `Hello, ${firstName}` : 'Your seller workspace'
  return <section className="seller-dashboard">
    <div className="seller-dashboard-heading">
      <div><p className="eyebrow">Seller overview</p><h1>{heading}</h1></div>
      <a className="seller-new-desktop button button-primary" href="/seller/listings#create-listing">New listing</a>
    </div>
    {listingState === 'loading' ? (
      <div className="seller-status-skeletons"><span /><span /><span /><span /></div>
    ) : listingState === 'error' ? (
      <div className="seller-inline-error" role="alert"><p>{listingError}</p><button type="button" onClick={() => setListingRetry((value) => value + 1)}>Retry</button></div>
    ) : (
      <div className="seller-summary-grid">
        <a href="/seller/listings?status=draft"><strong>{summary.draft}</strong><span>Draft</span></a>
        <a href="/seller/listings?status=review"><strong>{summary.pending}</strong><span>In review</span></a>
        <a href="/seller/listings?status=live"><strong>{summary.live}</strong><span>Live</span></a>
        <a href="/seller/listings?status=sold"><strong>{summary.sold}</strong><span>Sold</span></a>
      </div>
    )}

    <section className="seller-attention">
      <h2>Needs your attention</h2>
      {orderState === 'loading' || listingState === 'loading'
        ? <div className="seller-skeleton-row" />
        : attention.length > 0
          ? <ul>{attention.map((item) => <li key={item.label}><a href={item.href}>{item.label}<span aria-hidden="true">→</span></a></li>)}</ul>
          : <p>You're all caught up.</p>}
      {orderState === 'error' && <div className="seller-inline-error" role="alert"><p>{orderError}</p><button type="button" onClick={() => setOrderRetry((value) => value + 1)}>Retry</button></div>}
    </section>

    <section className="seller-payout-card">
      <h2>Payout details</h2>
      {payoutState === 'loading' ? <div className="seller-skeleton-row" /> : payoutState === 'error'
        ? <div className="seller-inline-error" role="alert"><p>{payoutError}</p><button type="button" onClick={() => setPayoutRetry((value) => value + 1)}>Retry</button></div>
        : payout?.configured
          ? <p>{maskPayoutLabel(payout)}</p>
          : <><p>Add payout details</p><a className="button button-secondary" href="/account#payout-title">Add payout details</a></>}
    </section>

    <section className="seller-dashboard-list">
      <div className="seller-section-heading"><h2>Recent listings</h2><a href="/seller/listings">Open listings →</a></div>
      {listingState === 'loading' ? <div className="seller-skeleton-row" /> : listingState === 'error' ? null : listings.length === 0
        ? <p>No listings yet.</p>
        : listings.slice(0, 5).map((listing) => {
          const photo = listing.coverImageUrl || listing.images?.[0]?.image_url || null
          return <article className="seller-dashboard-listing" key={listing.id}>
            {photo ? <img src={photo} alt="" width="56" height="56" /> : <span className="seller-listing-photo-placeholder" aria-label="No photo" />}
            <div><h3>{listing.title}</h3><span className={`seller-status seller-status-${listing.status}`}>{sellerStatusLabel(listing.status)}</span></div>
            <p>{formatSellerPrice(listing.asking_price)}</p>
            <a href={listing.status === 'draft' ? `/seller/listings?draft=${encodeURIComponent(listing.id)}#edit-draft` : `/listing/${encodeURIComponent(listing.canonicalKey || listing.id)}`}>{listing.status === 'draft' ? 'Continue listing' : listing.published_at ? 'View listing' : 'Open listings'}</a>
          </article>
        })}
    </section>
    <a className="seller-new-mobile" href="/seller/listings#create-listing">New listing</a>
  </section>
}
