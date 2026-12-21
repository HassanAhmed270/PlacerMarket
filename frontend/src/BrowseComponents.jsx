import { useState } from 'react'
import { formatListingPrice, listingLocationLine, listingPhotoBadge, shouldShowPhoto } from './lib/listingCard.js'

function ListingCard({ listing }) {
  const [imageFailed, setImageFailed] = useState(false)
  const showPhoto = shouldShowPhoto(listing, imageFailed)
  const badge = listingPhotoBadge(listing)
  const locationLine = listingLocationLine(listing)

  return (
    <li className="listing-card">
      <a href={`/listing/${encodeURIComponent(listing.canonicalKey || listing.id)}`}>
        <div className={`listing-card-image${showPhoto ? '' : ' listing-card-image-empty'}`}>
          {showPhoto
            ? (
              <img
                src={listing.coverImageUrl}
                alt={listing.title}
                loading="lazy"
                decoding="async"
                width="400"
                height="500"
                onError={() => setImageFailed(true)}
              />
            )
            : <span>No photo yet</span>}
          {badge && <span className="listing-card-badge">{badge}</span>}
        </div>
        <div className="listing-card-copy">
          <span className="listing-card-price">{formatListingPrice(listing.asking_price)}</span>
          <span className="listing-card-title">{listing.title}</span>
          {locationLine && <span className="listing-card-location">{locationLine}</span>}
        </div>
      </a>
    </li>
  )
}

export function ListingGrid({ listings = [] }) {
  if (!listings.length) return <p className="category-message" role="status">No listings are available yet.</p>

  return (
    <ul className="listing-grid">
      {listings.map((listing) => <ListingCard key={listing.id} listing={listing} />)}
    </ul>
  )
}

export function BrowseState({ state, error, noun = 'listings' }) {
  if (state === 'loading') return <p className="category-message" role="status">Loading {noun}…</p>
  if (state === 'error') return <p className="workspace-error" role="alert">{error || `We couldn't load ${noun}. Please try again.`}</p>
  return null
}
