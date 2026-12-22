import { useEffect, useMemo, useRef, useState } from 'react'
import { ListingGrid } from './BrowseComponents.jsx'
import { api } from './lib/api.js'
import { buildSearchUrl } from './lib/browse.js'
import { loadSizeFilterOptions, normalizeSizeFilters, toggleSizeFilter } from './lib/sizeFilters.js'
import { useToast } from './components/toastContext.js'
import { activeFilterChips, countActiveFilters, priceQuickRanges } from './lib/searchFilters.js'
import { getColourSwatch } from './lib/colorSwatches.js'
import { resolveSearchRequest } from './lib/searchState.js'
import './SearchPage.css'

const RECENT_SEARCHES_KEY = 'poshaak.recent-searches'
const FILTER_KEYS = ['mainCategoryId', 'subCategoryId', 'condition', 'minPrice', 'maxPrice', 'cityId', 'colorId', 'brandId', 'fabricId']

function readRecentSearches() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(RECENT_SEARCHES_KEY) || '[]')
    return Array.isArray(saved) ? saved.filter((item) => typeof item === 'string').slice(0, 5) : []
  } catch {
    return []
  }
}

function rememberSearch(query) {
  if (!query) return
  const recent = [query, ...readRecentSearches().filter((item) => item.toLowerCase() !== query.toLowerCase())].slice(0, 5)
  try { window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(recent)) } catch {}
}

function paramsToFilters(params) {
  return Object.fromEntries(FILTER_KEYS.map((key) => [key, params.get(key) || '']))
}

function SearchPage() {
  const toast = useToast()
  const initialParams = new URLSearchParams(window.location.search)
  const [query, setQuery] = useState(initialParams.get('q') || '')
  const [filters, setFilters] = useState(() => paramsToFilters(initialParams))
  const [sizes, setSizes] = useState(() => normalizeSizeFilters(initialParams.getAll('size')))
  const [sort, setSort] = useState(initialParams.get('sort') || '')
  const [results, setResults] = useState(null)
  const [state, setState] = useState('idle')
  const [error, setError] = useState('')
  const [catalogError, setCatalogError] = useState('')
  const [categories, setCategories] = useState([])
  const [subCategories, setSubCategories] = useState([])
  const [cities, setCities] = useState([])
  const [attributes, setAttributes] = useState({ colors: [], brands: [], fabrics: [] })
  const [vocabulary, setVocabulary] = useState(null)
  const [recentSearches, setRecentSearches] = useState(readRecentSearches)
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [version, setVersion] = useState(0)
  const [cursorHistory, setCursorHistory] = useState([])
  const [sizeOptions, setSizeOptions] = useState([])
  const [sizeOptionsState, setSizeOptionsState] = useState(initialParams.has('mainCategoryId') || initialParams.has('subCategoryId') ? 'loading' : 'idle')
  const [sizeOptionsRetry, setSizeOptionsRetry] = useState(0)
  const [sheetOpen, setSheetOpen] = useState(false)
  const sheetRef = useRef(null)
  const filterButtonRef = useRef(null)
  const wasSheetOpenRef = useRef(false)

  useEffect(() => {
    let active = true
    Promise.all([
      api.getMainCategories(), api.getCities(),
      api.getManagedAttributes('color'), api.getManagedAttributes('brand'),
      api.getManagedAttributes('fabric'), api.getSearchVocabulary(),
    ]).then(([main, cityList, colors, brands, fabrics, words]) => {
      if (!active) return
      setCategories(main)
      setCities(cityList)
      setAttributes({ colors, brands, fabrics })
      setVocabulary(words)
    }).catch((cause) => {
      if (active) {
        setCatalogError("Filters aren't available right now. Try again.")
        toast.fromError(cause, 'browse')
      }
    })
    return () => { active = false }
  }, [toast])

  useEffect(() => {
    let active = true
    if (!filters.mainCategoryId) return () => { active = false }
    api.getSubCategories(filters.mainCategoryId).then((items) => {
      if (active) setSubCategories(items)
    }).catch((cause) => {
      if (active) {
        setCatalogError("Filters aren't available right now. Try again.")
        toast.fromError(cause, 'browse')
      }
    })
    return () => { active = false }
  }, [filters.mainCategoryId, toast])

  useEffect(() => {
    let active = true
    if (!filters.mainCategoryId && !filters.subCategoryId) return () => { active = false }
    loadSizeFilterOptions(api, { mainCategoryId: filters.mainCategoryId, subCategoryId: filters.subCategoryId })
      .then((items) => {
        if (!active) return
        setSizeOptions(items)
        setSizeOptionsState(items.length ? 'ready' : 'empty')
      }).catch((cause) => {
        if (!active) return
        setSizeOptionsState('error')
      })
    return () => { active = false }
  }, [filters.mainCategoryId, filters.subCategoryId, sizeOptionsRetry])

  useEffect(() => {
    let active = true
    const params = new URLSearchParams(window.location.search)
    const currentQuery = (params.get('q') || '').trim()
    const currentFilters = paramsToFilters(params)
    const currentSizes = normalizeSizeFilters(params.getAll('size'))
    const request = {
      q: currentQuery,
      ...Object.fromEntries(Object.entries(currentFilters).filter(([, value]) => value)),
      ...(currentSizes.length ? { size: currentSizes } : {}),
      sort: params.get('sort') || (currentQuery ? 'relevance' : 'newest'),
      cursor: params.get('cursor') || undefined,
    }
    if (!currentQuery && !FILTER_KEYS.some((key) => currentFilters[key]) && !currentSizes.length) return () => { active = false }
    api.searchListings(request).then((data) => {
      if (!active) return
      setResults(data)
      setState('ready')
    }).catch((cause) => {
      if (!active) return
      setError("We couldn't load results. Try again.")
      setState('error')
      toast.fromError(cause, 'browse')
    })
    return () => { active = false }
  }, [version, toast])

  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search)
      setQuery(params.get('q') || '')
      setFilters(paramsToFilters(params))
      setSizes(normalizeSizeFilters(params.getAll('size')))
      setSort(params.get('sort') || '')
      setError('')
      setVersion((value) => value + 1)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    if (!sheetOpen) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    sheetRef.current?.querySelector('button, input, select')?.focus()

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setSheetOpen(false)
      }
      if (event.key === 'Tab' && sheetRef.current) {
        const focusable = [...sheetRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')]
        if (!focusable.length) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [sheetOpen])

  useEffect(() => {
    if (sheetOpen) {
      wasSheetOpenRef.current = true
    } else if (wasSheetOpenRef.current) {
      wasSheetOpenRef.current = false
      filterButtonRef.current?.focus()
    }
  }, [sheetOpen])

  const suggestions = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle || !vocabulary) return []
    const terms = [
      ...(vocabulary.categories || []).map((item) => item.name || item.value),
      ...(vocabulary.brands || []), ...(vocabulary.fabrics || []), ...(vocabulary.colors || []),
      ...(vocabulary.synonyms || []).flatMap((item) => [item.source, item.target]),
    ].filter((item) => typeof item === 'string')
    return [...new Set(terms.filter((item) => item.toLocaleLowerCase().includes(needle)))].slice(0, 6)
  }, [query, vocabulary])

  function setFilter(key, value) {
    if (key === 'mainCategoryId') setSubCategories([])
    if (key === 'mainCategoryId' || key === 'subCategoryId') {
      setSizes([])
      setSizeOptions([])
      setSizeOptionsState(value ? 'loading' : 'idle')
    }
    setFilters((current) => ({ ...current, [key]: value, ...(key === 'mainCategoryId' ? { subCategoryId: '' } : {}) }))
  }

  function toggleSize(value) {
    setSizes((current) => toggleSizeFilter(current, value))
  }

  function applySearch(nextCursor = '', overrides = {}) {
    const resolved = resolveSearchRequest({ query, filters, sizes, sort }, overrides, nextCursor)
    const resolvedFilters = overrides.filters !== undefined ? { ...overrides.filters } : { ...filters }
    const resolvedSizes = overrides.sizes !== undefined ? [...overrides.sizes] : [...sizes]
    const resolvedQuery = overrides.query !== undefined ? String(overrides.query).trim() : query
    window.history.pushState({}, '', resolved.url)
    setQuery(resolvedQuery)
    setFilters(resolvedFilters)
    setSizes(resolvedSizes)
    setSort(resolved.sort)
    setError('')
    setState(resolved.normalizedQuery || resolved.hasFilters ? 'loading' : 'idle')
    if (!resolved.normalizedQuery && !resolved.hasFilters) setResults(null)
    if (resolved.normalizedQuery) { rememberSearch(resolved.normalizedQuery); setRecentSearches(readRecentSearches()) }
    setShowSuggestions(false)
    setVersion((value) => value + 1)
  }

  function chooseSuggestion(value) {
    setQuery(value)
    rememberSearch(value)
    setRecentSearches(readRecentSearches())
    const nextSort = sort || 'relevance'
    window.history.pushState({}, '', buildSearchUrl({ query: value, filters: { ...filters, size: sizes }, sort: nextSort }))
    setSort(nextSort)
    setError('')
    setState('loading')
    setShowSuggestions(false)
    setVersion((value) => value + 1)
  }

  function handleSubmit(event) {
    event.preventDefault()
    setCursorHistory([])
    applySearch()
  }

  function handleNextPage() {
    if (!results?.nextCursor) return
    const currentCursor = new URLSearchParams(window.location.search).get('cursor') || ''
    setCursorHistory((history) => [...history, currentCursor])
    applySearch(results.nextCursor)
  }

  function handlePreviousPage() {
    if (!cursorHistory.length) return
    const previousCursor = cursorHistory[cursorHistory.length - 1]
    setCursorHistory((history) => history.slice(0, -1))
    applySearch(previousCursor)
  }

  function closeFilterSheet(apply = false) {
    setSheetOpen(false)
    if (apply) applySearch()
  }

  const lookups = useMemo(() => ({
    categories, subCategories, cities,
    colors: attributes.colors, brands: attributes.brands, fabrics: attributes.fabrics,
  }), [categories, subCategories, cities, attributes])
  const chips = activeFilterChips({ query, filters, sizes, lookups })
  const activeFilterCount = countActiveFilters({ query, filters, sizes, lookups })

  function removeChip(chip) {
    let nextFilters = { ...filters }
    let nextSizes = [...sizes]
    if (chip.key.startsWith('size:')) {
      nextSizes = nextSizes.filter((size) => size !== chip.key.slice(5))
    } else if (chip.key === 'price' || chip.key === 'minPrice' || chip.key === 'maxPrice') {
      nextFilters = { ...nextFilters, minPrice: '', maxPrice: '' }
    } else if (chip.key === 'mainCategoryId') {
      nextFilters = { ...nextFilters, mainCategoryId: '', subCategoryId: '' }
      nextSizes = []
    } else {
      nextFilters = { ...nextFilters, [chip.key]: '' }
    }
    applySearch('', { filters: nextFilters, sizes: nextSizes })
  }

  const selectedSearch = new URLSearchParams(window.location.search)
  const hasSearch = Boolean(selectedSearch.get('q') || FILTER_KEYS.some((key) => selectedSearch.get(key)) || selectedSearch.getAll('size').length)

  return (
    <main className="search-page" aria-labelledby="search-title">
      <div className="search-page-heading">
        <p className="eyebrow">Poshaak marketplace</p>
        <h1 id="search-title">Find your next favorite</h1>
      </div>
      <form className="search-form" onSubmit={handleSubmit}>
        <div className="search-query-wrap">
          <label htmlFor="browse-query">Search the marketplace</label>
          <input id="browse-query" name="q" type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            onFocus={() => setShowSuggestions(true)} onBlur={() => window.setTimeout(() => setShowSuggestions(false), 120)}
            autoComplete="off" placeholder="Try silk, kurta, or a brand" />
          {showSuggestions && suggestions.length > 0 && <ul className="search-suggestions" role="listbox" aria-label="Search suggestions">
            {suggestions.map((suggestion) => <li key={suggestion}><button type="button" role="option" onMouseDown={() => chooseSuggestion(suggestion)}>{suggestion}</button></li>)}
          </ul>}
        </div>
      </form>

      <div className="search-mobile-bar">
        <button ref={filterButtonRef} type="button" onClick={() => setSheetOpen(true)}>Filters · {activeFilterCount}</button>
        <label><span className="sr-only">Sort by</span><select name="sort" value={sort || (query ? 'relevance' : 'newest')} onChange={(event) => applySearch('', { sort: event.target.value })}>
          {query && <option value="relevance">Relevance</option>}<option value="newest">Newest</option>
          <option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option>
        </select></label>
      </div>

      {chips.length > 0 && <div className="active-filter-chips" aria-label="Active filters">
        {chips.map((chip) => <button type="button" key={chip.key} onClick={() => removeChip(chip)} aria-label={`Remove ${chip.label}`}>{chip.label} ×</button>)}
        <a href="/search">Clear all</a>
      </div>}

      {!query.trim() && recentSearches.length > 0 && <section className="recent-searches" aria-label="Recent searches">
        <h2>Recent searches</h2>{recentSearches.map((item) => <button type="button" key={item} onClick={() => chooseSuggestion(item)}>{item}</button>)}
      </section>}

      {catalogError && <div className="search-catalog-error" role="alert"><p>{catalogError}</p><button type="button" onClick={() => window.location.reload()}>Retry</button></div>}

      <div className="search-layout">
        <aside className="search-desktop-filters" aria-label="Filters">
          <h2>Filters</h2>
          <label>Main category<select name="mainCategoryId" value={filters.mainCategoryId} onChange={(event) => setFilter('mainCategoryId', event.target.value)}><option value="">All categories</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>Sub-category / occasion<select name="subCategoryId" value={filters.subCategoryId} onChange={(event) => setFilter('subCategoryId', event.target.value)} disabled={!filters.mainCategoryId}><option value="">Any sub-category</option>{subCategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>Condition<select name="condition" value={filters.condition} onChange={(event) => setFilter('condition', event.target.value)}><option value="">Any condition</option><option value="brand_new">Brand new</option><option value="pre_owned">Pre-owned</option><option value="custom_made">Custom made</option><option value="replica">Replica</option></select></label>
          <label>Minimum price<input name="minPrice" inputMode="numeric" type="number" min="0" value={filters.minPrice} onChange={(event) => setFilter('minPrice', event.target.value)} /></label>
          <label>Maximum price<input name="maxPrice" inputMode="numeric" type="number" min="0" value={filters.maxPrice} onChange={(event) => setFilter('maxPrice', event.target.value)} /></label>
          <label>Seller city<select name="cityId" value={filters.cityId} onChange={(event) => setFilter('cityId', event.target.value)}><option value="">Any city</option>{cities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>Color<select name="colorId" value={filters.colorId} onChange={(event) => setFilter('colorId', event.target.value)}><option value="">Any color</option>{attributes.colors.map((item) => <option key={item.id} value={item.id}>{item.value}</option>)}</select></label>
          <label>Brand<select name="brandId" value={filters.brandId} onChange={(event) => setFilter('brandId', event.target.value)}><option value="">Any brand</option>{attributes.brands.map((item) => <option key={item.id} value={item.id}>{item.value}</option>)}</select></label>
          <label>Fabric<select name="fabricId" value={filters.fabricId} onChange={(event) => setFilter('fabricId', event.target.value)}><option value="">Any fabric</option>{attributes.fabrics.map((item) => <option key={item.id} value={item.id}>{item.value}</option>)}</select></label>
          <fieldset className="size-filter"><legend>Size</legend>{sizeOptionsState === 'ready' && sizeOptions.map((option) => <button key={option.value} type="button" aria-pressed={sizes.includes(option.value)} disabled={!sizes.includes(option.value) && sizes.length >= 10} onClick={() => toggleSize(option.value)}>{option.label}</button>)}<p className="form-hint">{sizes.length >= 10 ? 'You can select up to 10 sizes.' : 'Select up to 10 sizes.'}</p></fieldset>
          <button type="button" className="search-desktop-apply" onClick={() => applySearch()}>Apply search &amp; filters</button>
        </aside>

        {hasSearch && <section className="search-results" aria-label="Search results">
          <label className="search-desktop-sort"><span className="sr-only">Sort by</span><select name="sort" value={sort || (query ? 'relevance' : 'newest')} onChange={(event) => applySearch('', { sort: event.target.value })}>
            {query && <option value="relevance">Relevance</option>}<option value="newest">Newest</option>
            <option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option>
          </select></label>
          {state === 'error' && <div className="search-results-error" role="alert"><p>{error}</p><button type="button" onClick={() => { setState('loading'); setVersion((value) => value + 1) }}>Retry</button></div>}
          {state === 'ready' && results?.items?.length === 0 && <div className="search-empty" role="status"><h2>Nothing matches yet</h2><p><a href="/search">Remove a filter</a> · <a href="/search">Search all pieces</a></p></div>}
          {state === 'ready' && results?.items?.length > 0 && <>
            <p className="results-summary">{results.items.length} listings on this page</p>
            <ListingGrid listings={results.items} />
            <div className="pagination-controls"><button type="button" disabled={!cursorHistory.length} onClick={handlePreviousPage}>Previous</button><button type="button" disabled={!results.hasNextPage} onClick={handleNextPage}>Next</button></div>
          </>}
          {state === 'loading' && <div className="search-loading" role="status">Loading listings…</div>}
        </section>}
      </div>

      {sheetOpen && <div className="filter-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeFilterSheet(false) }}>
        <section ref={sheetRef} className="filter-sheet" role="dialog" aria-modal="true" aria-labelledby="filter-sheet-title">
          <header><h2 id="filter-sheet-title">Filters</h2><button type="button" aria-label="Close filters" onClick={() => closeFilterSheet(false)}>×</button></header>
          <div className="filter-sheet-content">
            <fieldset><legend>Category</legend><label>Main category<select name="mainCategoryId" value={filters.mainCategoryId} onChange={(event) => setFilter('mainCategoryId', event.target.value)}><option value="">All categories</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              {filters.mainCategoryId && <label>Sub-category / occasion<select name="subCategoryId" value={filters.subCategoryId} onChange={(event) => setFilter('subCategoryId', event.target.value)}><option value="">Any sub-category</option>{subCategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
            </fieldset>
            <fieldset><legend>Price</legend><div className="price-fields"><label>Minimum price<input name="minPrice" inputMode="numeric" type="number" min="0" value={filters.minPrice} onChange={(event) => setFilter('minPrice', event.target.value)} /></label><label>Maximum price<input name="maxPrice" inputMode="numeric" type="number" min="0" value={filters.maxPrice} onChange={(event) => setFilter('maxPrice', event.target.value)} /></label></div>
              <div className="quick-ranges">{priceQuickRanges.map((range) => <button type="button" key={range.key} onClick={() => setFilters((current) => ({ ...current, minPrice: range.minPrice, maxPrice: range.maxPrice }))}>{range.label}</button>)}</div>
            </fieldset>
            <fieldset className="size-filter"><legend>Size</legend>{sizeOptionsState === 'loading' && <p role="status">Loading size options…</p>}{sizeOptionsState === 'error' && <button type="button" onClick={() => setSizeOptionsRetry((value) => value + 1)}>Retry size options</button>}<div className="size-filter-chips">{sizeOptions.map((option) => <button key={option.value} type="button" aria-pressed={sizes.includes(option.value)} disabled={!sizes.includes(option.value) && sizes.length >= 10} onClick={() => toggleSize(option.value)}>{option.label}</button>)}</div><p className="form-hint">{sizes.length >= 10 ? 'You can select up to 10 sizes.' : 'Select up to 10 sizes.'}</p></fieldset>
            <fieldset><legend>Condition</legend><div className="condition-chips">{[['brand_new', 'Brand new'], ['pre_owned', 'Pre-owned'], ['custom_made', 'Custom made'], ['replica', 'Replica']].map(([value, label]) => <button type="button" key={value} aria-pressed={filters.condition === value} onClick={() => setFilter('condition', filters.condition === value ? '' : value)}>{label}</button>)}</div></fieldset>
            <fieldset><legend>Colour</legend>{attributes.colors.length > 0 ? <div className="colour-swatches">{attributes.colors.map((item) => { const swatch = getColourSwatch(item.value); return <button type="button" key={item.id} aria-pressed={filters.colorId === item.id} onClick={() => setFilter('colorId', filters.colorId === item.id ? '' : item.id)}><span className="colour-swatch" style={{ background: swatch.background }}>{filters.colorId === item.id && <span aria-hidden="true">✓</span>}{swatch.letter}</span><span>{item.value}</span></button> })}</div> : <label>Color<select name="colorId" value={filters.colorId} onChange={(event) => setFilter('colorId', event.target.value)}><option value="">Any color</option></select></label>}</fieldset>
            <label>Brand<select name="brandId" value={filters.brandId} onChange={(event) => setFilter('brandId', event.target.value)}><option value="">Any brand</option>{attributes.brands.map((item) => <option key={item.id} value={item.id}>{item.value}</option>)}</select></label>
            <label>Fabric<select name="fabricId" value={filters.fabricId} onChange={(event) => setFilter('fabricId', event.target.value)}><option value="">Any fabric</option>{attributes.fabrics.map((item) => <option key={item.id} value={item.id}>{item.value}</option>)}</select></label>
            <label>Seller city<select name="cityId" value={filters.cityId} onChange={(event) => setFilter('cityId', event.target.value)}><option value="">Any city</option>{cities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          </div>
          <footer><a href="/search" onClick={(event) => { event.preventDefault(); const emptyFilters = Object.fromEntries(FILTER_KEYS.map((key) => [key, ''])); applySearch('', { filters: emptyFilters, sizes: [] }); closeFilterSheet(false) }}>Clear all</a><button type="button" onClick={() => closeFilterSheet(true)}>Show results</button></footer>
        </section>
      </div>}
    </main>
  )
}

export default SearchPage
