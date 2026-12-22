import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ListingGrid } from './BrowseComponents.jsx'
import { api } from './lib/api.js'
import { getBuyDestination, getListingViewState } from './lib/browse.js'
import { POLL_INTERVALS, schedulePolling } from './lib/polling.js'
import { getMessageErrorMessage } from './lib/seoValidation.js'
import { formatPakistanDate } from './lib/pakistanTime.js'
import { humanizeError } from './lib/humanizeError.js'
import { useToast } from './components/toastContext.js'
import { formatListingPrice } from './lib/listingCard.js'
import { buyState, factsList, statusPill, slideIndexFromScroll, clampIndex } from './lib/listingDetail.js'
import './ListingDetail.css'

const ListingReviews = lazy(() => import('./ListingReviews.jsx'))

function PublicListingDetail({ id }) {
  const toast = useToast()
  const [listing, setListing] = useState(null)
  const [error, setError] = useState('')
  const [statusCode, setStatusCode] = useState(0)
  const [selectedImage, setSelectedImage] = useState(0)
  const [actionError, setActionError] = useState('')
  const [descriptionExpanded, setDescriptionExpanded] = useState(false)
  const galleryRef = useRef(null)
  const [isFavorite, setIsFavorite] = useState(false)
  const [conversationId, setConversationId] = useState('')
  const [messages, setMessages] = useState([])
  const [messageText, setMessageText] = useState('')
  const [messageState, setMessageState] = useState('idle')
  const [messageError, setMessageError] = useState('')

  useEffect(() => {
    if (!conversationId) return undefined
    let active = true
    async function refreshMessages() {
      try {
        const result = await api.getConversationMessages(conversationId)
        await api.markConversationRead(conversationId)
        if (active) setMessages(result.messages || [])
      } catch (cause) {
        if (active) {
          const result = humanizeError(cause, 'message')
          setMessageError(result.message || result.title)
          toast.fromError(cause, 'message')
        }
      }
    }
    const stopChatPolling = schedulePolling(refreshMessages, POLL_INTERVALS.openChat)
    const stopInboxPolling = schedulePolling(
      () => api.getConversationInbox().catch((cause) => {
        if (active) {
          const result = humanizeError(cause, 'message')
          setMessageError(result.message || result.title)
          toast.fromError(cause, 'message')
        }
      }),
      POLL_INTERVALS.unread,
    )
    return () => {
      active = false
      stopChatPolling()
      stopInboxPolling()
    }
  }, [conversationId])

  useEffect(() => {
    let active = true
    const originalTitle = document.title
    const description = document.querySelector('meta[name="description"]')
    const originalDescription = description?.getAttribute('content')
    const canonical = document.querySelector('link[rel="canonical"]')
    const originalCanonical = canonical?.getAttribute('href')
    const robots = document.querySelector('meta[name="robots"]')
    const originalRobots = robots?.getAttribute('content')
    const meta = description || document.createElement('meta')
    const link = canonical || document.createElement('link')
    const robotsMeta = robots || document.createElement('meta')
    if (!description) {
      meta.name = 'description'
      document.head.append(meta)
    }
    if (!canonical) {
      link.rel = 'canonical'
      document.head.append(link)
    }
    if (!robots) {
      robotsMeta.name = 'robots'
      document.head.append(robotsMeta)
    }
    api.getPublicListing(id).then((result) => {
      if (!active) return
      const canonicalPath = `/listing/${result.canonicalKey}`
      if (window.location.pathname !== canonicalPath) window.history.replaceState({}, '', canonicalPath)
      document.title = result.seo.choice.title
      meta.content = result.seo.choice.description
      link.href = new URL(result.canonicalUrl, window.location.origin).href
      robotsMeta.content = result.sold || result.unavailable ? 'noindex,follow' : 'index,follow'
      setListing(result)
    }).catch((cause) => {
      if (active) {
        setStatusCode(cause.status || 0)
        if (cause.status === 410) robotsMeta.content = 'noindex,follow'
        setError("We couldn't find this listing")
      }
    })
    return () => {
      active = false
      document.title = originalTitle
      if (description) {
        if (originalDescription === null) description.removeAttribute('content')
        else description.content = originalDescription
      } else {
        meta.remove()
      }
      if (canonical) {
        if (originalCanonical === null) canonical.removeAttribute('href')
        else canonical.href = originalCanonical
      } else {
        link.remove()
      }
      if (robots) {
        if (originalRobots === null) robots.removeAttribute('content')
        else robots.content = originalRobots
      } else {
        robotsMeta.remove()
      }
    }
  }, [id])

  function navigate(path) {
    window.history.pushState({}, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }

  function listingPath() {
    return window.location.pathname
  }

  async function ensureAuthentication() {
    if (api.isAuthenticated()) return true
    try {
      const result = await api.refresh()
      api.setAccessToken(result.accessToken)
      return true
    } catch (cause) {
      if (cause.status === 401 || cause.status === 403) {
        const destination = getBuyDestination({ authenticated: false, listingPath: listingPath() })
        window.location.assign(destination.url)
        return false
      }
      throw cause
    }
  }

  async function handleBuy() {
    setActionError('')
    try {
      if (api.isAuthenticated()) {
        navigate(`/checkout/${encodeURIComponent(listing.id)}`)
        return
      }
      const result = await api.refresh()
      api.setAccessToken(result.accessToken)
      navigate(`/checkout/${encodeURIComponent(listing.id)}`)
    } catch (cause) {
      if (cause.status === 401 || cause.status === 403) {
        const destination = getBuyDestination({ authenticated: false, listingPath: listingPath() })
        window.location.assign(destination.url)
      } else {
        toast.fromError(cause, 'buy')
      }
    }
  }

  async function toggleFavorite() {
    setActionError('')
    try {
      if (!await ensureAuthentication()) return
      if (isFavorite) {
        await api.removeFavorite(listing.id)
        setIsFavorite(false)
        toast.success('Removed from favorites', '', { action: { label: 'View saved', href: '/favorites' } })
      } else {
        await api.addFavorite(listing.id)
        setIsFavorite(true)
        toast.success('Added to favorites', '', { action: { label: 'View saved', href: '/favorites' } })
      }
    } catch (cause) {
      const result = humanizeError(cause, 'favorite')
      const code = cause?.payload?.code
      const inlineValidation = code === 'validation_failed' || cause?.status === 400 || cause?.status === 422
      if (inlineValidation) setActionError(result.message || result.title)
      else {
        setActionError('')
        toast.fromError(cause, 'favorite')
      }
    }
  }

  async function shareListing() {
    setActionError('')
    try {
      const { url } = await api.getShareUrl(listing.id)
      if (navigator.share) {
        await navigator.share({ title: listing.title, url })
        toast.success('Listing shared.')
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
        toast.success('Listing link copied.')
      } else {
        toast.info('Share this listing', url)
      }
    } catch (cause) {
      if (cause.name !== 'AbortError') toast.fromError(cause, 'share')
    }
  }

  async function openMessages() {
    setActionError('')
    setMessageError('')
    setMessageState('loading')
    try {
      if (!await ensureAuthentication()) {
        setMessageState('idle')
        return
      }
      const conversation = await api.startConversation(listing.id)
      setConversationId(conversation.id)
      const result = await api.getConversationMessages(conversation.id)
      await api.markConversationRead(conversation.id)
      setMessages(result.messages || [])
      setMessageState('ready')
    } catch (cause) {
      setMessageError(humanizeError(cause, 'message').message || humanizeError(cause, 'message').title)
      toast.fromError(cause, 'message')
      setMessageState('error')
    }
  }

  async function sendMessage(event) {
    event.preventDefault()
    if (!messageText.trim() || !conversationId) return
    setMessageError('')
    try {
      const message = await api.sendConversationMessage(conversationId, messageText)
      setMessages((current) => [message, ...current])
      setMessageText('')
    } catch (cause) {
      setMessageError(getMessageErrorMessage(cause))
    }
  }

  if (error) {
    const state = getListingViewState(statusCode, null)
    if (state === 'gone') return <main className="unavailable-page" data-status="410"><p className="eyebrow">410 · Gone</p><h1>Listing no longer available</h1><p>This item was removed and is no longer available to browse.</p><a href="/search">Browse other listings</a></main>
    return <main className="unavailable-page" data-status={statusCode}><p className="eyebrow">Listing unavailable</p><h1>We couldn't find this listing</h1><p role="alert">We couldn't find this listing</p><a href="/search">Browse listings</a></main>
  }
  if (!listing) return <main className="account-shell"><p role="status">Loading listing…</p></main>

  const viewState = getListingViewState(200, listing)
  if (viewState === 'unavailable') {
    return <main className="unavailable-page" data-status="200"><p className="eyebrow">Temporarily unavailable</p><h1>This listing is taking a pause</h1><p>The seller has temporarily paused this item. Please check back later.</p><a href="/search">Browse other listings</a></main>
  }
  const images = listing.images || []
  const image = images[selectedImage]
  const canBuy = viewState === 'available' && !listing.reserved
  const canMessage = viewState === 'available'
  const state = buyState(viewState, Boolean(listing.reserved), canMessage)
  const status = statusPill(viewState, Boolean(listing.reserved))
  const facts = factsList(listing)

  function handleGalleryScroll(event) {
    const element = event.currentTarget
    setSelectedImage(slideIndexFromScroll(element.scrollLeft, element.clientWidth, images.length))
  }

  function chooseImage(index) {
    const nextIndex = clampIndex(index, images.length)
    setSelectedImage(nextIndex)
    if (galleryRef.current) galleryRef.current.scrollTo({ left: nextIndex * galleryRef.current.clientWidth, behavior: 'smooth' })
  }

  return (
    <main className="listing-detail-page">
      <nav className="listing-breadcrumbs listing-breadcrumbs-desktop" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><a href="/categories">Browse</a><span aria-hidden="true">/</span><span aria-current="page">{listing.title}</span></nav>
      <a className="listing-back-mobile" href="/search">← Back to results</a>
      <div className="listing-detail-grid">
        <section className="listing-gallery-wrap" aria-label="Listing images">
          <div className="listing-gallery" ref={galleryRef} onScroll={handleGalleryScroll}>
            {images.length > 0
              ? images.map((item, index) => (
                <div className="listing-gallery-slide" key={item.id || index}>
                  <img src={item.image_url} alt={`${listing.title}, view ${index + 1}`} width="400" height="500" loading={index === 0 ? 'eager' : 'lazy'} decoding="async" />
                </div>
              ))
              : <div className="listing-image-placeholder" role="img" aria-label="No listing image available">No photo yet</div>}
            {images.length > 0 && <span className="listing-gallery-counter">{selectedImage + 1} / {images.length}</span>}
          </div>
          {images.length > 1 && <div className="listing-thumbnails" aria-label="Choose image">
            {images.map((item, index) => <button type="button" key={item.id} className={selectedImage === index ? 'selected' : ''} aria-label={`Show image ${index + 1}`} aria-pressed={selectedImage === index} onClick={() => chooseImage(index)}>
              <img src={item.image_url} alt="" />
            </button>)}
          </div>}
        </section>
        <article className="listing-detail-copy">
          <h1>{listing.title}</h1>
          <p className="listing-price">{formatListingPrice(listing.asking_price)}</p>
          <span className={`listing-status listing-status-${status.tone}`}>{status.label}</span>
          <button className="listing-share-inline" type="button" onClick={shareListing}>Share</button>
          {listing.description && (
            <div className="listing-description-block">
              <p className={descriptionExpanded ? 'listing-description expanded' : 'listing-description'}>{listing.description}</p>
              <button type="button" aria-expanded={descriptionExpanded} onClick={() => setDescriptionExpanded((value) => !value)}>
                {descriptionExpanded ? 'Show less' : 'Read more'}
              </button>
            </div>
          )}
          {facts.length > 0 && <div className="listing-facts" aria-label="Listing facts">
            {facts.map((fact) => <div key={fact.label}><span>{fact.label}</span><strong>{fact.value}</strong></div>)}
          </div>}
          <div className="listing-trust-box">
            <p>Every seller is approved</p>
            <p>Payment is held until you receive your order</p>
            <p>Problem? You can open a dispute</p>
          </div>
          <div className="listing-actions">
            {state.primary === 'buy' && <button className="button button-buy" type="button" onClick={handleBuy}>Buy</button>}
            {state.primary === 'sold' && <span className="listing-disabled-action">Sold</span>}
            {state.primary === 'reserved' && <span className="listing-disabled-action">Reserved</span>}
            <button className="button button-secondary" type="button" onClick={toggleFavorite}>{isFavorite ? 'Saved' : 'Save'}</button>
            {state.canMessage && <button className="button button-secondary" type="button" onClick={openMessages}>Message seller</button>}
          </div>
          {actionError && <p className="workspace-error" role="alert">{actionError}</p>}
          {conversationId && <section className="message-panel" aria-label="Message seller">
            <h2>Message the seller</h2>
            {messageState === 'loading' && <p role="status">Opening conversation…</p>}
            {messageState === 'error' && <p className="workspace-error" role="alert">{messageError}</p>}
            {messageState === 'ready' && <>
              <ol className="message-list">{[...messages].reverse().map((message) => <li key={message.id}>{message.body}</li>)}</ol>
              {messageError && <p className="workspace-error" role="alert">{messageError}</p>}
              <form onSubmit={sendMessage}>
                <label htmlFor="seller-message">Your message</label>
                <textarea id="seller-message" rows="3" value={messageText} onChange={(event) => setMessageText(event.target.value)} maxLength="1000" required />
                <button className="button button-secondary" type="submit">Send</button>
              </form>
            </>}
          </section>}
        </article>
      </div>
      <aside className="listing-mobile-action-bar" aria-label="Listing actions">
        <div className="listing-mobile-price"><span>Price</span><strong>{formatListingPrice(listing.asking_price)}</strong></div>
        {state.primary === 'buy' && <button type="button" className="listing-mobile-buy" onClick={handleBuy}>Buy</button>}
        {state.primary === 'sold' && <span className="listing-mobile-status">Sold</span>}
        {state.primary === 'reserved' && <span className="listing-mobile-status">Reserved</span>}
        <button type="button" onClick={toggleFavorite}>{isFavorite ? 'Saved' : 'Save'}</button>
        {state.canMessage && <button type="button" onClick={openMessages}>Message</button>}
      </aside>
      {listing.seller && <aside className="seller-card">
        <p className="eyebrow">Seller</p><h2>Meet the seller</h2>
        {listing.seller.averageRating != null && <p>{Number(listing.seller.averageRating).toFixed(1)} rating · {listing.seller.ratingCount} reviews</p>}
        {listing.seller.joinDate && <p>On Poshaak since {formatPakistanDate(listing.seller.joinDate)}</p>}
      </aside>}
      <Suspense fallback={<section className="listing-reviews" aria-live="polite"><p>Loading reviews…</p></section>}>
        <ListingReviews listingKey={listing.canonicalKey || id} />
      </Suspense>
      {viewState === 'sold' && listing.similarItems?.length > 0 && <section className="similar-listings" aria-labelledby="similar-title">
        <p className="eyebrow">More to discover</p><h2 id="similar-title">Similar pieces</h2>
        <ListingGrid listings={listing.similarItems} />
      </section>}
    </main>
  )
}

export default PublicListingDetail
