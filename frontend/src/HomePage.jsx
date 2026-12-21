import { useEffect, useState } from 'react'
import { ListingGrid } from './BrowseComponents.jsx'
import { api } from './lib/api.js'
import { getHomeSellerPromo } from './lib/homePromo.js'
import { useToast } from './components/toastContext.js'
import { formatListingPrice } from './lib/listingCard.js'
import './HomePage.css'

const OCCASIONS = ['Bridal', 'Mehndi', 'Eid', 'Formal', 'Everyday', 'Shoes', 'Shawls']

function HomePage({ user }) {
  const toast = useToast()
  const [categories, setCategories] = useState([])
  const [categoryState, setCategoryState] = useState('loading')
  const [listings, setListings] = useState([])
  const [listingState, setListingState] = useState('loading')
  const [listingError, setListingError] = useState('')
  const [listingRetry, setListingRetry] = useState(0)
  const sellerPromo = getHomeSellerPromo(user)

  useEffect(() => {
    let active = true
    api.getMainCategories()
      .then((result) => {
        if (!active) return
        setCategories(Array.isArray(result) ? result : [])
        setCategoryState('ready')
      })
      .catch(() => {
        if (active) setCategoryState('unavailable')
      })
    api.getFilteredListings()
      .then((result) => {
        if (!active) return
        setListings(result.slice(0, 8))
        setListingState('ready')
      })
      .catch((cause) => {
        if (!active) return
        setListingError(cause.message)
        setListingState('error')
        toast.fromError(cause, 'browse')
      })

    return () => { active = false }
  }, [listingRetry, toast])

  const newestWithPhoto = listings.find((listing) => typeof listing.coverImageUrl === 'string' && listing.coverImageUrl.trim())

  return (
    <main id="top" className="home-page">
      <section className="home-search-strip" aria-label="Search listings">
        <form className="home-search-form" action="/search" role="search">
          <label className="sr-only" htmlFor="home-search">Search listings</label>
          <input id="home-search" name="q" type="search" placeholder="Search clothing, brands, or styles" />
          <button type="submit">Search</button>
        </form>
        <div className="occasion-chips" aria-label="Popular searches">
          {OCCASIONS.map((occasion) => (
            <a key={occasion} href={`/search?q=${encodeURIComponent(occasion)}`}>{occasion}</a>
          ))}
        </div>
      </section>

      {listingState === 'loading' && (
        <section className="home-hero" aria-label="Loading featured listing">
          <div className="home-hero-skeleton-copy"><span /><span /></div>
          <div className="home-hero-skeleton-photo" />
        </section>
      )}
      {listingState === 'ready' && newestWithPhoto && (
        <section className="home-hero" aria-labelledby="hero-title">
          <div className="home-hero-copy">
            <h1 id="hero-title">Well-made pieces, ready for a <span>second life</span>.</h1>
            <p>Pre-loved fashion from sellers across Pakistan, checked before it reaches you.</p>
            <a href={`/listing/${encodeURIComponent(newestWithPhoto.canonicalKey || newestWithPhoto.id)}`}>
              <strong>{newestWithPhoto.title}</strong>
              <span>{formatListingPrice(newestWithPhoto.asking_price)}</span>
              <span className="home-hero-link">View this piece <span aria-hidden="true">→</span></span>
            </a>
          </div>
          <div className="home-hero-photo">
            <img
              src={newestWithPhoto.coverImageUrl}
              alt={newestWithPhoto.title}
              loading="eager"
              decoding="async"
              width="400"
              height="500"
            />
          </div>
        </section>
      )}
      {(listingState !== 'loading' && (listingState !== 'ready' || !newestWithPhoto)) && (
        <section className="home-hero home-hero-search-only" aria-labelledby="hero-title">
          <h1 id="hero-title">Well-made pieces, ready for a <span>second life</span>.</h1>
        </section>
      )}

      <section className="home-categories" id="categories" aria-labelledby="categories-title">
        <div className="section-heading">
          <h2 id="categories-title">Explore categories</h2>
        </div>
        {categoryState === 'loading' && (
          <div className="home-category-skeletons" role="status" aria-label="Loading categories">
            {[0, 1, 2, 3].map((item) => <span key={item} />)}
          </div>
        )}
        {categoryState === 'unavailable' && (
          <p className="category-message" role="status">
            Categories will appear here when the catalog is available.
          </p>
        )}
        {categoryState === 'ready' && categories.length === 0 && (
          <p className="category-message" role="status">No categories are available yet.</p>
        )}
        {categoryState === 'ready' && categories.length > 0 && (
          <ul className="category-list">
            {categories.map((category) => (
              <li key={category.id}>
                <a className="category-card" href={`/category/${encodeURIComponent(category.id)}`}>
                <span>{category.name}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="home-newest" aria-labelledby="newest-title">
        <div className="section-heading">
          <h2 id="newest-title">Newest finds</h2>
          <a className="section-index" href="/search">See everything <span aria-hidden="true">→</span></a>
        </div>
        {listingState === 'loading' && (
          <div className="home-listing-skeletons" aria-label="Loading listings">
            {[0, 1, 2, 3].map((item) => <div key={item} className="home-card-skeleton" />)}
          </div>
        )}
        {listingState === 'error' && (
          <div className="home-listing-error" role="alert">
            <p>We couldn't load listings. Try again.</p>
            <button type="button" onClick={() => { setListingState('loading'); setListingRetry((value) => value + 1) }}>Retry</button>
          </div>
        )}
        {listingState === 'ready' && <ListingGrid listings={listings} />}
      </section>

      <section className="home-trust" aria-label="Marketplace assurances">
        <p>Every seller is approved</p>
        <p>Payment is held until you receive your order</p>
        <p>Problem? You can open a dispute</p>
      </section>

      <section className="home-sell" aria-labelledby="sell-title">
        <h2 id="sell-title">Sell with us</h2>
        {sellerPromo?.message && <p>{sellerPromo.message}</p>}
        {sellerPromo && <a href={sellerPromo.href}>{sellerPromo.label} <span aria-hidden="true">→</span></a>}
      </section>
    </main>
  )
}

export default HomePage
