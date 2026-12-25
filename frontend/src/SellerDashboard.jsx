import { useEffect, useState } from 'react'
import { api } from './lib/api.js'
import { navigationFor } from './lib/navigation.js'
import { getSellerChecklist } from './lib/sellerAccess.js'
import { formatSellerPrice, sellerStatusLabel, summarizeSellerListings } from './lib/sellerDashboard.js'
import { useToast } from './components/toastContext.js'
import { humanizeError } from './lib/humanizeError.js'
import { attentionListBuilder, maskPayoutLabel } from './lib/sellerShell.js'
import { getSellerOrderAllowedActions } from './lib/orderFlows.js'
import { formatPakistanDateTime } from './lib/pakistanTime.js'
import { formatPkr, payoutMethodLabel, payoutOrderLabel } from './lib/payouts.js'
import { blobToDataUrl } from './lib/imageData.js'
import { getSellerPayoutStatusLabel } from './lib/sellerOrders.js'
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
  const [paidPayouts, setPaidPayouts] = useState([])
  const [paidPayoutsState, setPaidPayoutsState] = useState('loading')
  const [paidPayoutsError, setPaidPayoutsError] = useState('')
  const [paidPayoutsRetry, setPaidPayoutsRetry] = useState(0)
  const [paidPayoutsNextBefore, setPaidPayoutsNextBefore] = useState(null)
  const [proofPayoutId, setProofPayoutId] = useState(null)
  const [proofUrl, setProofUrl] = useState('')
  const [proofLoading, setProofLoading] = useState(false)
  const [proofError, setProofError] = useState('')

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

  useEffect(() => {
    if (user?.role !== 'seller') return undefined
    let active = true
    api.getMyPayouts().then((result) => {
      if (!active) return
      setPaidPayouts(Array.isArray(result.payouts) ? result.payouts : [])
      setPaidPayoutsNextBefore(result.nextBefore || null)
      setPaidPayoutsState('ready')
      setPaidPayoutsError('')
    }).catch((cause) => {
      if (!active) return
      setPaidPayoutsError("Payments sent to you couldn't be loaded right now.")
      setPaidPayoutsState('error')
      toast.fromError(cause, 'seller')
    })
    return () => { active = false }
  }, [paidPayoutsRetry, toast, user?.role])

  useEffect(() => {
    if (!proofPayoutId) return undefined
    let active = true
    api.getSellerPayoutProof(proofPayoutId).then((blob) => {
      return blobToDataUrl(blob)
    }).then((dataUrl) => {
      if (active) setProofUrl(dataUrl)
    }).catch((cause) => {
      if (!active) return
      const result = humanizeError(cause, 'seller')
      setProofError(result.message || result.title)
    }).finally(() => {
      if (active) setProofLoading(false)
    })
    return () => {
      active = false
    }
  }, [proofPayoutId])

  const summary = summarizeSellerListings(listings)
  const changesCount = listings.filter((item) => ['rejected', 'unpublished'].includes(item.status)).length
  const orderCount = orders.filter((order) => getSellerOrderAllowedActions(order).length > 0).length
  const attention = attentionListBuilder({ draftCount: summary.draft, changesCount, orderCount })
  const firstName = user?.fullName?.trim().split(/\s+/)[0]
  const heading = firstName ? `Hello, ${firstName}` : 'Your seller workspace'

  function openPaidPayoutProof(payoutId) {
    if (proofPayoutId === payoutId) return
    setProofUrl('')
    setProofError('')
    setProofLoading(true)
    setProofPayoutId(payoutId)
  }

  function closePaidPayoutProof() {
    setProofPayoutId(null)
    setProofUrl('')
    setProofError('')
    setProofLoading(false)
  }

  async function loadMorePaidPayouts() {
    if (!paidPayoutsNextBefore || paidPayoutsState !== 'ready') return
    setPaidPayoutsState('loading-more')
    setPaidPayoutsError('')
    try {
      const result = await api.getMyPayouts({ before: paidPayoutsNextBefore })
      setPaidPayouts((current) => [...current, ...(result.payouts || [])])
      setPaidPayoutsNextBefore(result.nextBefore || null)
      setPaidPayoutsState('ready')
    } catch (cause) {
      setPaidPayoutsError("Payments sent to you couldn't be loaded right now.")
      setPaidPayoutsState('ready')
      toast.fromError(cause, 'seller')
    }
  }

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

    {user?.role === 'seller' && orderState !== 'error' && <section className="seller-dashboard-list" aria-labelledby="seller-recent-sales-title">
      <h2 id="seller-recent-sales-title">Recent sales</h2>
      {orderState === 'loading'
        ? <p role="status">Loading sales…</p>
        : orders.length === 0
          ? <p>No sales yet.</p>
          : orders.slice(0, 5).map((order) => (
            <article className="seller-paid-payout" key={order.orderId}>
              <p><a href={`/seller/orders/${encodeURIComponent(order.orderId)}`}>{order.title}</a></p>
              <p className="seller-payout-status">{getSellerPayoutStatusLabel(order)}</p>
            </article>
          ))}
    </section>}

    <section className="seller-payout-card">
      <h2>Payout details</h2>
      {payoutState === 'loading' ? <div className="seller-skeleton-row" /> : payoutState === 'error'
        ? <div className="seller-inline-error" role="alert"><p>{payoutError}</p><button type="button" onClick={() => setPayoutRetry((value) => value + 1)}>Retry</button></div>
        : payout?.configured
          ? <p>{maskPayoutLabel(payout)}</p>
          : <><p>Add payout details</p><a className="button button-secondary" href="/account#payout-title">Add payout details</a></>}
    </section>

    {user?.role === 'seller' && <section className="seller-dashboard-list seller-paid-payouts" aria-labelledby="seller-paid-payouts-title">
      <div className="seller-section-heading"><h2 id="seller-paid-payouts-title">Payments sent to you</h2></div>
      {paidPayoutsState === 'loading'
        ? <p role="status">Loading payments…</p>
        : paidPayoutsState === 'error'
          ? <div className="seller-inline-error" role="alert"><p>{paidPayoutsError}</p><button type="button" onClick={() => {
            setPaidPayoutsState('loading')
            setPaidPayoutsRetry((value) => value + 1)
          }}>Retry</button></div>
          : paidPayouts.length === 0
            ? <p>No payments sent yet.</p>
            : <>
              {paidPayouts.map((item) => {
                const sentOn = item.paidOn
                  ? formatPakistanDateTime(`${item.paidOn}T12:00:00+05:00`)
                  : 'date unavailable'
                return <article className="seller-paid-payout" key={item.payoutId}>
                  <p>{payoutOrderLabel(item.orderRef)} - {formatPkr(item.amount)} - sent on {sentOn} via {payoutMethodLabel(item.method)} - Reference {item.transferReference || 'not available'}</p>
                  <p>Please check your account. If you did not receive this money, contact support.</p>
                  {item.hasProof && <button className="seller-proof-button" type="button" onClick={() => openPaidPayoutProof(item.payoutId)}>View proof</button>}
                </article>
              })}
              {paidPayoutsError && <div className="seller-inline-error" role="alert"><p>{paidPayoutsError}</p><button type="button" onClick={loadMorePaidPayouts}>Retry</button></div>}
              {paidPayoutsNextBefore && <button className="seller-proof-button" type="button" disabled={paidPayoutsState === 'loading-more'} onClick={loadMorePaidPayouts}>
                {paidPayoutsState === 'loading-more' ? 'Loading…' : 'Load more payments'}
              </button>}
            </>}
      {proofPayoutId && <dialog open className="seller-proof-dialog" aria-label="Transfer proof" aria-modal="true">
        <div>
          <button className="seller-proof-close" type="button" onClick={closePaidPayoutProof}>Close proof</button>
          {proofLoading && <p role="status">Loading proof…</p>}
          {proofError && <p role="alert">{proofError}</p>}
          {proofUrl && <img src={proofUrl} alt="Transfer proof" />}
        </div>
      </dialog>}
    </section>}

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
