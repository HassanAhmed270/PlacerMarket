import { useEffect, useState } from 'react'
import { api } from './lib/api.js'
import { BrowseState, ListingGrid } from './BrowseComponents.jsx'
import { loadSizeFilterOptions, normalizeSizeFilters, toggleSizeFilter } from './lib/sizeFilters.js'

function CategoryPage({ mainCategoryId, subCategoryId, cityId }) {
  const [categories, setCategories] = useState([])
  const [subCategories, setSubCategories] = useState([])
  const [cities, setCities] = useState([])
  const [listings, setListings] = useState([])
  const [state, setState] = useState('loading')
  const [error, setError] = useState('')
  const [selectedSizes, setSelectedSizes] = useState(() => normalizeSizeFilters(new URLSearchParams(window.location.search).getAll('size')))
  const [sizeRetry, setSizeRetry] = useState(0)
  const [sizeLoad, setSizeLoad] = useState(null)
  const sizeScope = `${mainCategoryId || ''}:${subCategoryId || ''}`
  const sizeLoadState = !mainCategoryId ? 'idle' : sizeLoad?.scope === sizeScope ? sizeLoad.status : 'loading'
  const sizeOptions = sizeLoad?.scope === sizeScope ? sizeLoad.options : []

  useEffect(() => {
    let active = true
    Promise.all([
      api.getMainCategories(),
      mainCategoryId ? api.getSubCategories(mainCategoryId) : Promise.resolve([]),
      api.getCities(),
    ]).then(([main, subs, cityList]) => {
      if (!active) return
      setCategories(main)
      setSubCategories(subs)
      setCities(cityList)
    }).catch((cause) => {
      if (active) {
        setError(cause.message)
        setState('error')
      }
    })
    return () => { active = false }
  }, [mainCategoryId])

  useEffect(() => {
    let active = true
    if (!mainCategoryId) return () => { active = false }
    loadSizeFilterOptions(api, { mainCategoryId, subCategoryId }).then((items) => {
      if (!active) return
      setSizeLoad({ scope: sizeScope, status: items.length ? 'ready' : 'empty', options: items, error: '' })
    }).catch((cause) => {
      if (!active) return
      setSizeLoad({
        scope: sizeScope,
        status: 'error',
        options: [],
        error: cause.payload?.error || cause.message || 'We could not load size options.',
      })
    })
    return () => { active = false }
  }, [mainCategoryId, subCategoryId, sizeScope, sizeRetry])

  useEffect(() => {
    let active = true
    const filters = {}
    if (mainCategoryId) filters.mainCategoryId = mainCategoryId
    if (subCategoryId) filters.subCategoryId = subCategoryId
    if (cityId) filters.cityId = cityId
    if (selectedSizes.length) filters.size = selectedSizes
    api.getFilteredListings(filters).then((result) => {
      if (!active) return
      setListings(result)
      setState('ready')
    }).catch((cause) => {
      if (active) {
        setError(cause.message)
        setState('error')
      }
    })
    return () => { active = false }
  }, [mainCategoryId, subCategoryId, cityId, selectedSizes])

  useEffect(() => {
    const onPopState = () => {
      setSelectedSizes(normalizeSizeFilters(new URLSearchParams(window.location.search).getAll('size')))
      setError('')
      setState('loading')
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  function toggleSize(value) {
    const nextSizes = toggleSizeFilter(selectedSizes, value)
    setSelectedSizes(nextSizes)
    setState('loading')
    setError('')
    const params = new URLSearchParams(window.location.search)
    params.delete('size')
    params.delete('cursor')
    nextSizes.forEach((item) => params.append('size', item))
    const query = params.toString()
    window.history.pushState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
  }

  function retrySizes() {
    setSizeLoad({ scope: sizeScope, status: 'loading', options: [], error: '' })
    setSizeRetry((value) => value + 1)
  }

  const category = categories.find((item) => item.id === mainCategoryId)
  const subCategory = subCategories.find((item) => item.id === subCategoryId)
  const city = cities.find((item) => item.id === cityId)
  const title = subCategory?.name || category?.name || 'All categories'
  const heading = cityId ? `${title} in ${city?.name || 'your selected city'}` : title

  return (
    <main className="category-section browse-page">
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <a href="/">Home</a><span aria-hidden="true">/</span>
        {category && <><a href={`/category/${encodeURIComponent(category.id)}`}>{category.name}</a>{subCategory && <span aria-hidden="true">/</span>}</>}
        {subCategory && <span aria-current="page">{subCategory.name}</span>}
        {!category && <span aria-current="page">Categories</span>}
      </nav>
      <p className="eyebrow">Browse Poshaak</p>
      <h1>{heading}</h1>
      {!mainCategoryId && (
        <ul className="category-list browse-category-list">
          {categories.map((item) => (
            <li key={item.id}><a className="category-card" href={`/category/${encodeURIComponent(item.id)}`}>
              <span>{item.name}</span><span className="category-arrow" aria-hidden="true">↗</span>
            </a></li>
          ))}
        </ul>
      )}
      {category && !subCategoryId && (
        <nav className="subcategory-nav" aria-label="Sub-categories">
          {subCategories.map((item) => (
            <a key={item.id} href={`/category/${encodeURIComponent(category.id)}/${encodeURIComponent(item.id)}`}>{item.name}</a>
          ))}
        </nav>
      )}
      {category && <label className="category-city-filter">Shop this category by seller city
        <select value={cityId || ''} onChange={(event) => {
          const nextPath = event.target.value
            ? `/category/${encodeURIComponent(category.id)}/city/${encodeURIComponent(event.target.value)}`
            : `/category/${encodeURIComponent(category.id)}`
          window.location.assign(nextPath)
        }}>
          <option value="">All cities</option>
          {cities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      {mainCategoryId && sizeLoadState === 'loading' && <p className="category-message" role="status">Loading size options…</p>}
      {mainCategoryId && sizeLoadState === 'error' && <div>
        <p className="workspace-error" role="alert">We could not load size options. {sizeLoad?.error}</p>
        <button className="text-button" type="button" onClick={retrySizes}>Retry size options</button>
      </div>}
      {mainCategoryId && sizeLoadState === 'empty' && <p className="category-message" role="status">No size options are available for this category.</p>}
      {sizeLoadState === 'ready' && sizeOptions.length > 0 && <fieldset className="size-filter">
        <legend>Size</legend>
        <div className="size-filter-chips" role="group" aria-label="Size options">
          {sizeOptions.map((option) => <button
            key={option.value}
            className="size-filter-chip"
            type="button"
            aria-pressed={selectedSizes.includes(option.value)}
            disabled={!selectedSizes.includes(option.value) && selectedSizes.length >= 10}
            onClick={() => toggleSize(option.value)}
          >{option.label}</button>)}
        </div>
        <p className="form-hint">{selectedSizes.length >= 10 ? 'You can select up to 10 sizes.' : 'Select up to 10 sizes.'}</p>
      </fieldset>}
      <section aria-label={`${title} listings`}>
        <BrowseState state={state} error={error} />
        {state === 'ready' && <ListingGrid listings={listings} />}
      </section>
    </main>
  )
}

export default CategoryPage
