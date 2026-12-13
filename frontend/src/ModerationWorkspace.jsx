import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './lib/api.js'
import WorkspaceFrame, { ErrorMessage } from './WorkspaceFrame.jsx'
import ReviewModerationQueue from './ReviewModerationQueue.jsx'
import AdminDisputes from './AdminDisputes.jsx'
import { loadModerationQueues } from './lib/moderationQueues.js'

const EMPTY_QUEUE = { items: [], error: '', unavailable: false, loading: true }

function ModeratorImage({ src }) {
  const [objectUrl, setObjectUrl] = useState('')
  useEffect(() => {
    let active = true
    let createdUrl = ''
    if (src) api.getAuthenticatedImage(src).then((url) => {
      createdUrl = url
      if (active) setObjectUrl(url)
      else URL.revokeObjectURL(url)
    }).catch(() => {})
    return () => {
      active = false
      if (createdUrl) URL.revokeObjectURL(createdUrl)
    }
  }, [src])
  return objectUrl ? <img className="moderation-photo" src={objectUrl} alt="Processed seller photo" /> : <span>Photo processing or unavailable</span>
}

function ModerationWorkspace({ onSignOut, embedded = false, role }) {
  const [listingQueue, setListingQueue] = useState({ ...EMPTY_QUEUE })
  const [revisionQueue, setRevisionQueue] = useState({ ...EMPTY_QUEUE })
  const [attributeQueue, setAttributeQueue] = useState({ ...EMPTY_QUEUE })
  const [reasons, setReasons] = useState({})
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const revisionsUnavailable = useRef(false)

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
          <article className="moderation-card" key={listing.id}>
            <h3>{listing.title || 'Title unavailable'}</h3>
            {listing.asking_price != null && <p>PKR {listing.asking_price} · {listing.is_high_value ? 'High value' : 'Standard review'}</p>}
            <dl>
              {listing.seller_id && <><dt>Seller ID</dt><dd>{listing.seller_id}</dd></>}
              {listing.main_category_id && <><dt>Category ID</dt><dd>{listing.main_category_id}</dd></>}
              {listing.sub_category_id && <><dt>Sub-category ID</dt><dd>{listing.sub_category_id}</dd></>}
              {listing.size_option_id && <><dt>Size option ID</dt><dd>{listing.size_option_id}</dd></>}
            </dl>
            <div className="seo-review">
              <strong>SEO text · {listing.seo_choice === 'custom' ? 'Seller-written — review' : 'System recommendation'}</strong>
              {listing.seo_choice === 'custom'
                ? <p><strong>Seller SEO title:</strong> {listing.seo_title}<br /><strong>Seller SEO description:</strong> {listing.seo_description}</p>
                : <p>Recommendation is based on listing details and seller city.</p>}
            </div>
            <div className="moderation-photos">
              {(listing.photos || []).map((photo) => (
                <div key={photo.id}>
                  <ModeratorImage src={photo.imageUrl} />
                  <strong>{photo.slot === 'other' ? 'Detail' : photo.slot || 'Unlabeled'}</strong>
                  {photo.labelConfirmedAt ? <span>Confirmed</span> : (
                    <>
                      <button className="text-button" type="button" onClick={() => run(() => api.confirmListingPhoto(photo.id), 'Photo label confirmed.')}>Confirm label</button>
                      <label>Rejection reason<input value={reasons[photo.id] || ''} onChange={(event) => setReasons({ ...reasons, [photo.id]: event.target.value })} /></label>
                      <button className="text-button" type="button" disabled={!reasons[photo.id]} onClick={() => run(() => api.rejectListingPhoto(photo.id, reasons[photo.id]), 'Photo rejected with reason.')}>Reject photo</button>
                    </>
                  )}
                </div>
              ))}
              {!(listing.photos || []).length && <p>No photos were returned.</p>}
            </div>
            <label>Listing rejection reason<input value={reasons[listing.id] || ''} onChange={(event) => setReasons({ ...reasons, [listing.id]: event.target.value })} /></label>
            <button className="button button-primary" type="button" onClick={() => run(() => api.approveListing(listing.id), 'Listing approved.')}>Approve listing</button>
            <button className="text-button" type="button" disabled={!reasons[listing.id]} onClick={() => run(() => api.rejectListing(listing.id, reasons[listing.id]), 'Listing rejected.')}>Reject listing</button>
          </article>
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
    </WorkspaceFrame>
  )
}

export default ModerationWorkspace
