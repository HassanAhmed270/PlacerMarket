import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './lib/api.js'
import WorkspaceFrame, { ErrorMessage } from './WorkspaceFrame.jsx'
import ReviewModerationQueue from './ReviewModerationQueue.jsx'
import AdminDisputes from './AdminDisputes.jsx'
import { loadModerationQueues } from './lib/moderationQueues.js'
import { getReviewCardViewModel, humanizeReviewFieldName } from './lib/reviewCard.js'

const EMPTY_QUEUE = { items: [], error: '', unavailable: false, loading: true }

function ModeratorImage({ photo, onLoaded, cachedDataUrl }) {
  const [imageDataUrl, setImageDataUrl] = useState(cachedDataUrl || '')
  const [loadError, setLoadError] = useState(false)
  useEffect(() => {
    let active = true
    if (photo.imageUrl && !cachedDataUrl) api.getAuthenticatedImage(photo.imageUrl, photo.id).then((url) => {
      if (!active) return
      setImageDataUrl(url)
      onLoaded(photo.id, url)
    }).catch(() => {
      if (active) setLoadError(true)
    })
    return () => {
      active = false
    }
  }, [photo.id, photo.imageUrl, onLoaded, cachedDataUrl])
  if (imageDataUrl) return <img className="moderation-photo" src={imageDataUrl} alt={`${photo.label} listing photo`} />
  return <span role={loadError ? 'alert' : 'status'}>{loadError ? 'Preview unavailable' : 'Loading photo…'}</span>
}

function ModerationWorkspace({ onSignOut, embedded = false, role }) {
  const [listingQueue, setListingQueue] = useState({ ...EMPTY_QUEUE })
  const [revisionQueue, setRevisionQueue] = useState({ ...EMPTY_QUEUE })
  const [attributeQueue, setAttributeQueue] = useState({ ...EMPTY_QUEUE })
  const [reasons, setReasons] = useState({})
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const revisionsUnavailable = useRef(false)
  const [loadedImageUrls, setLoadedImageUrls] = useState({})
  const lightboxDialog = useRef(null)
  const lightboxCloseButton = useRef(null)
  const lightboxTrigger = useRef(null)
  const [lightbox, setLightbox] = useState(null)
  const onImageLoaded = useCallback((photoId, dataUrl) => {
    setLoadedImageUrls((current) => current[photoId] ? current : { ...current, [photoId]: dataUrl })
  }, [])
  const closeLightbox = useCallback(() => setLightbox(null), [])

  useEffect(() => {
    if (!lightbox) return undefined
    lightboxCloseButton.current?.focus()
    function trapDialogFocus(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeLightbox()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = [...lightboxDialog.current.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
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
    document.addEventListener('keydown', trapDialogFocus)
    return () => {
      document.removeEventListener('keydown', trapDialogFocus)
      lightboxTrigger.current?.focus()
      lightboxTrigger.current = null
    }
  }, [lightbox, closeLightbox])

  const refresh = useCallback(async (queues = ['listings', 'revisions', ...(role === 'moderator' ? [] : ['attributes'])]) => {
    const requested = new Set(queues)
    if (requested.has('listings')) setListingQueue((current) => ({ ...current, loading: true, error: '' }))
    if (requested.has('revisions') && !revisionsUnavailable.current) {
      setRevisionQueue((current) => ({ ...current, loading: true, error: '' }))
    }
    if (requested.has('attributes') && role !== 'moderator') {
      setAttributeQueue((current) => ({ ...current, loading: true, error: '' }))
    }

    const result = await loadModerationQueues({
      getListings: api.getListingModerationQueue,
      getRevisions: api.getListingRevisionQueue,
      getAttributes: role === 'moderator' ? undefined : api.getManagedAttributeApprovalQueue,
      queues,
      revisionsUnavailable: revisionsUnavailable.current,
    })
    if (result.listings) setListingQueue({ ...result.listings, loading: false })
    if (result.revisions) {
      if (result.revisions.unavailable) revisionsUnavailable.current = true
      setRevisionQueue({ ...result.revisions, loading: false })
    }
    if (result.attributes) setAttributeQueue({ ...result.attributes, loading: false })
  }, [role])

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      refresh().catch((cause) => { if (active) setError(cause.payload?.error || cause.message) })
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [refresh])

  async function run(action, done) {
    setError('')
    setMessage('')
    try {
      await action()
      setMessage(done)
      await refresh()
    } catch (cause) {
      setError(cause.payload?.error || cause.message)
    }
  }

  return (
    <WorkspaceFrame onSignOut={onSignOut} as={embedded ? 'div' : 'main'}>
      <p className="eyebrow">Review desk</p>
      <h1>Moderation queue</h1>
      <ErrorMessage>{error}</ErrorMessage>
      {message && <p role="status">{message}</p>}
      <button className="text-button" type="button" onClick={() => refresh().catch((cause) => setError(cause.message))}>Refresh queues</button>
      <section className="listing-panel">
        <h2>Listings, photos, and SEO text review</h2>
        {listingQueue.error && <div className="workspace-error" role="alert">
          <p>{listingQueue.error}</p>
          <button className="text-button" type="button" onClick={() => refresh(['listings'])}>Retry listings</button>
        </div>}
        {listingQueue.loading && <p role="status">Loading listings awaiting review…</p>}
        {listingQueue.items.map((listing) => (
          <ReviewListingCard
            key={listing.id}
            listing={listing}
            reasons={reasons}
            setReasons={setReasons}
            run={run}
            loadedImageUrls={loadedImageUrls}
            onImageLoaded={onImageLoaded}
            openLightbox={(photo) => {
              const dataUrl = loadedImageUrls[photo.id]
              if (!dataUrl) return
              lightboxTrigger.current = document.activeElement
              setLightbox({ label: photo.label, dataUrl })
            }}
          />
        ))}
        {!listingQueue.loading && !listingQueue.error && listingQueue.items.length === 0 && <p>No listings are waiting for review.</p>}
      </section>
      {!revisionQueue.unavailable && <section className="listing-panel">
        <h2>Content revisions and SEO text review</h2>
        {revisionQueue.error && <div className="workspace-error" role="alert">
          <p>{revisionQueue.error}</p>
          <button className="text-button" type="button" onClick={() => refresh(['revisions'])}>Retry revisions</button>
        </div>}
        {revisionQueue.loading && <p role="status">Loading content revisions…</p>}
        {revisionQueue.items.map((revision) => (
          <article className="moderation-card" key={revision.id}>
            <h3>{revision.proposed_title}</h3>
            <p>PKR {revision.proposed_asking_price} · {revision.current_title}</p>
            <div className="seo-review">
              <strong>SEO text · {revision.proposed_seo_choice === 'custom' ? 'Seller-written — review' : 'System recommendation'}</strong>
              {revision.proposed_seo_choice === 'custom'
                ? <p><strong>Seller SEO title:</strong> {revision.proposed_seo_title}<br /><strong>Seller SEO description:</strong> {revision.proposed_seo_description}</p>
                : <p>Recommendation is based on listing details and seller city.</p>}
            </div>
            <button className="button button-primary" type="button" onClick={() => run(() => api.approveListingRevision(revision.id), 'Revision approved and published.')}>Approve revision</button>
            <label>Rejection reason<input value={reasons[revision.id] || ''} onChange={(event) => setReasons({ ...reasons, [revision.id]: event.target.value })} /></label>
            <button className="text-button" type="button" disabled={!reasons[revision.id]} onClick={() => run(() => api.rejectListingRevision(revision.id, reasons[revision.id]), 'Revision rejected.')}>Reject revision</button>
          </article>
        ))}
        {!revisionQueue.loading && !revisionQueue.error && revisionQueue.items.length === 0 && <p>No pending revisions.</p>}
      </section>}
      {role !== 'moderator' && <section className="listing-panel">
        <h2>Custom attribute approval queue</h2>
        <p>Approved values become available in seller choices and catalog filters.</p>
        {attributeQueue.error && <div className="workspace-error" role="alert">
          <p>{attributeQueue.error}</p>
          <button className="text-button" type="button" onClick={() => refresh(['attributes'])}>Retry custom values</button>
        </div>}
        {attributeQueue.loading && <p role="status">Loading custom values awaiting approval…</p>}
        {attributeQueue.items.map((item) => (
          <article className="moderation-card" key={item.id}>
            <h3>{item.value}</h3>
            <p>{item.attribute_type} · Pending approval</p>
            <button className="button button-primary" type="button" onClick={() => run(() => api.approveManagedAttribute(item.id), 'Custom catalog value approved.')}>Approve value</button>
            <label>Rejection reason<input value={reasons[item.id] || ''} maxLength="500" onChange={(event) => setReasons({ ...reasons, [item.id]: event.target.value })} /></label>
            <button className="text-button" type="button" disabled={!reasons[item.id]?.trim()} onClick={() => run(() => api.rejectManagedAttribute(item.id, reasons[item.id]), 'Custom catalog value rejected.')}>Reject value</button>
          </article>
        ))}
        {!attributeQueue.loading && !attributeQueue.error && attributeQueue.items.length === 0 && <p>No custom values awaiting approval.</p>}
      </section>}
      <ReviewModerationQueue canRestore={false} />
      {role !== 'moderator' && <section className="listing-panel">
        <h2>Disputes</h2>
        <AdminDisputes canResolve={false} />
      </section>}
      {lightbox && <div className="review-lightbox-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeLightbox()
      }}>
        <div
          ref={lightboxDialog}
          className="review-lightbox"
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-lightbox-title"
        >
          <button ref={lightboxCloseButton} className="text-button" type="button" onClick={closeLightbox}>Close photo</button>
          <h2 id="review-lightbox-title">{lightbox.label} photo</h2>
          <img src={lightbox.dataUrl} alt={`${lightbox.label} listing photo enlarged`} />
        </div>
      </div>}
    </WorkspaceFrame>
  )
}

function ReviewListingCard({ listing, reasons, setReasons, run, loadedImageUrls, onImageLoaded, openLightbox }) {
  const view = getReviewCardViewModel(listing)
  return (
    <article className="moderation-card" aria-label={view.title || 'Listing awaiting review'}>
      {view.title && <h3>{view.title}</h3>}
      <div className="moderation-badges">
        {view.price && <strong>{view.price}</strong>}
        {view.condition && <span className="seller-status">{view.condition}</span>}
        <span className={`seller-status${view.highValue ? ' seller-status-pending_review' : ''}`}>
          {view.highValue ? 'High value' : 'Standard review'}
        </span>
        {view.evidenceSubmitted && <span className="seller-status">Evidence submitted</span>}
      </div>
      {(view.sellerName || view.sellerCity || view.memberSince) && <p className="moderation-seller">
        {view.sellerName}
        {view.sellerCity && ` · ${view.sellerCity}`}
        {view.memberSince && ` · ${view.memberSince}`}
      </p>}
      {view.categoryPath && <p><strong>Category:</strong> {view.categoryPath}</p>}
      {view.size && <p><strong>Size:</strong> {view.size}</p>}
      {view.description && <p className="moderation-description">{view.description}</p>}
      {view.attributes.length > 0 && <dl className="moderation-attributes">
        {view.attributes.map((attribute) => <div key={attribute.label}><dt>{attribute.label}</dt><dd>{attribute.value}</dd></div>)}
      </dl>}
      {view.measurements.length > 0 && <section className="moderation-measurements" aria-label="Listing measurements">
        <h4>Measurements</h4>
        <ul>{view.measurements.map((measurement) => <li key={measurement}>{measurement}</li>)}</ul>
      </section>}
      <div className="moderation-photos" aria-label="Listing photos">
        {view.photos.map((photo) => (
          <article className="moderation-photo-tile" key={photo.id || `missing-${photo.slot}`}>
            <strong>{photo.label}</strong>
            <span className={`seller-status seller-status-${photo.processingState}`}>
              {humanizeReviewFieldName(photo.processingState)}
            </span>
            {photo.imageUrl && photo.id ? <button
              className="moderation-photo-open"
              type="button"
              disabled={!loadedImageUrls[photo.id]}
              aria-label={`Open ${photo.label} photo`}
              onClick={() => openLightbox(photo)}
            >
              <ModeratorImage photo={photo} onLoaded={onImageLoaded} cachedDataUrl={loadedImageUrls[photo.id]} />
            </button> : <span className="moderation-photo-placeholder">
              {photo.processingState === 'missing' ? 'Photo missing' : 'Preview unavailable'}
            </span>}
            {photo.labelRejectedReason && <p>Previous label rejection: {photo.labelRejectedReason}</p>}
            {photo.id && (photo.labelConfirmedAt
              ? <span>Label confirmed</span>
              : <>
                <button className="text-button" type="button" onClick={() => run(() => api.confirmListingPhoto(photo.id), 'Photo label confirmed.')}>Confirm label</button>
                <label>Photo rejection reason<textarea value={reasons[photo.id] || ''} onChange={(event) => setReasons((current) => ({ ...current, [photo.id]: event.target.value }))} /></label>
                <button className="text-button" type="button" disabled={!reasons[photo.id]?.trim()} onClick={() => run(() => api.rejectListingPhoto(photo.id, reasons[photo.id]), 'Photo rejected with reason.')}>Reject photo</button>
              </>)}
          </article>
        ))}
      </div>
      <div className="seo-review">
        <strong>SEO text · {listing.seo_choice === 'custom' ? 'Seller-written — review' : 'System recommendation'}</strong>
        {listing.seo_choice === 'custom'
          ? <p><strong>Seller SEO title:</strong> {listing.seo_title}<br /><strong>Seller SEO description:</strong> {listing.seo_description}</p>
          : <p>Recommendation is based on listing details and seller city.</p>}
      </div>
      <details className="moderation-technical-details">
        <summary>Technical details</summary>
        <dl>{view.technicalDetails.map((field) => <div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>
      </details>
      <div className="moderation-card-actions">
        <label>Listing rejection reason<textarea value={reasons[listing.id] || ''} onChange={(event) => setReasons((current) => ({ ...current, [listing.id]: event.target.value }))} /></label>
        {view.approveDisabled && <p className="moderation-approval-hint" role="status">{view.approveDisabledReason}</p>}
        <button className="button button-primary" type="button" disabled={view.approveDisabled} onClick={() => run(() => api.approveListing(listing.id), 'Listing approved.')}>Approve listing</button>
        <button className="text-button" type="button" disabled={!reasons[listing.id]?.trim()} onClick={() => run(() => api.rejectListing(listing.id, reasons[listing.id]), 'Listing rejected.')}>Reject listing</button>
      </div>
    </article>
  )
}

export default ModerationWorkspace
