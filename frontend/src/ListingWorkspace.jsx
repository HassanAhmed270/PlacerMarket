import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { api } from './lib/api.js'
import WorkspaceFrame, { ErrorMessage } from './WorkspaceFrame.jsx'
import { getSeoValidation } from './lib/seoValidation.js'
import { canAccessSellerStudio } from './lib/sellerAccess.js'
import { isSizeRequired, withSizeOption } from './lib/sizeFilters.js'
import { createSingleFlight, formatSellerPrice, sellerStatusLabel } from './lib/sellerDashboard.js'
import { blobToDataUrl, isPreviewableImage } from './lib/imageData.js'
import { filterSellerListings, sellerStatusFromParam } from './lib/sellerShell.js'
import { humanizeError } from './lib/humanizeError.js'
import { useToast } from './components/toastContext.js'

const ModerationWorkspace = lazy(() => import('./ModerationWorkspace.jsx'))
const BecomeSellerPage = lazy(() => import('./SellerDashboard.jsx').then((module) => ({ default: module.BecomeSellerPage })))

const SLOT_LABELS = [
  ['front', 'Front (required)'], ['back', 'Back (required)'], ['other', 'Other / detail (required)'],
  ['optional_1', 'Optional photo 1'], ['optional_2', 'Optional photo 2'], ['optional_3', 'Optional photo 3'],
]

function ProtectedWorkspace({ path, onSignOut, role }) {
  const [state, setState] = useState(() => api.isAuthenticated() ? 'ready' : 'checking')
  const [token, setToken] = useState(() => api.isAuthenticated() ? 'restored' : '')

  useEffect(() => {
    let active = true
    if (api.isAuthenticated()) return () => { active = false }
    api.refresh().then((result) => {
      if (!active) return
      api.setAccessToken(result.accessToken)
      setToken(result.accessToken)
      setState('ready')
    }).catch(() => {
      if (active) setState('signed-out')
    })
    return () => { active = false }
  }, [])

  if (state === 'checking') return <WorkspaceFrame><p role="status">Restoring your secure session…</p></WorkspaceFrame>
  if (state === 'signed-out') return path === '/seller/listings'
    ? <WorkspaceFrame><h1>Sign in to sell</h1><p>Sign in to check your seller application or open your seller workspace.</p><a className="button button-primary" href="/login">Sign in</a><a href="/register">Create an account</a></WorkspaceFrame>
    : <WorkspaceFrame><h1>Sign in to continue</h1><p>Your secure session has expired.</p><a className="button button-primary" href="/login">Sign in</a></WorkspaceFrame>
  if (path === '/seller/listings') return <SellerAccess key={token} onSignOut={onSignOut} />
  if (path === '/moderation') {
    return (
      <Suspense fallback={<WorkspaceFrame onSignOut={onSignOut}><p role="status">Loading moderation tools…</p></WorkspaceFrame>}>
        <ModerationWorkspace onSignOut={onSignOut} role={role} />
      </Suspense>
    )
  }
  return <WorkspaceFrame><h1>Workspace not found</h1><a href="/">Return to Poshaak</a></WorkspaceFrame>
}

function SellerAccess({ onSignOut }) {
  const [me, setMe] = useState(null)
  const [state, setState] = useState('loading')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true
    api.getMe().then((currentUser) => {
      if (!active) return
      setMe(currentUser)
      if (active) setState('ready')
    }).catch((cause) => {
      if (!active) return
      setError(humanizeError(cause, 'listing.save').message || humanizeError(cause, 'listing.save').title)
      setState('error')
    })
    return () => { active = false }
  }, [retry])

  if (state === 'loading') return <WorkspaceFrame onSignOut={onSignOut}><p role="status">Checking your seller access…</p></WorkspaceFrame>
  if (state === 'error') return <WorkspaceFrame onSignOut={onSignOut}>
    <section className="workspace-card" aria-labelledby="seller-access-title">
      <h1 id="seller-access-title">Become a seller</h1>
      <p className="workspace-error" role="alert">{error}</p>
      <button className="button button-secondary" type="button" onClick={() => {
        setError('')
        setState('loading')
        setRetry((value) => value + 1)
      }}>Retry</button>
    </section>
  </WorkspaceFrame>
  if (canAccessSellerStudio(me?.role)) return <SellerListings key={me.id} onSignOut={onSignOut} />
  if (me?.role === 'buyer') return <BecomeSellerPage user={me} />
  return <WorkspaceFrame><h1>You don't have access to the seller studio</h1><a href="/sell">Sell with us</a></WorkspaceFrame>
}

function SellerListings({ onSignOut }) {
  const toast = useToast()
  const [listings, setListings] = useState([])
  const [listingStatus, setListingStatus] = useState(() => sellerStatusFromParam(new URLSearchParams(window.location.search).get('status')))
  const [createOpen, setCreateOpen] = useState(() => window.location.hash === '#create-listing' || Boolean(new URLSearchParams(window.location.search).get('draft')))
  const [categories, setCategories] = useState([])
  const [categoriesState, setCategoriesState] = useState('loading')
  const [categoryError, setCategoryError] = useState('')
  const [categoryRetry, setCategoryRetry] = useState(0)
  const [selectedMainCategoryId, setSelectedMainCategoryId] = useState('')
  const [subCategories, setSubCategories] = useState([])
  const [subCategoriesState, setSubCategoriesState] = useState('idle')
  const [subCategoryError, setSubCategoryError] = useState('')
  const [selectedSubCategoryId, setSelectedSubCategoryId] = useState('')
  const [sizeSystem, setSizeSystem] = useState('')
  const [sizeOptions, setSizeOptions] = useState([])
  const [sizeOptionsState, setSizeOptionsState] = useState('idle')
  const [sizeOptionsError, setSizeOptionsError] = useState('')
  const [selectedCondition, setSelectedCondition] = useState('')
  const [conditions, setConditions] = useState([])
  const [managedAttributes, setManagedAttributes] = useState({ color: [], fabric: [], brand: [] })
  const [fields, setFields] = useState([])
  const [revisions, setRevisions] = useState({})
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [draftId, setDraftId] = useState('')
  const [uploadState, setUploadState] = useState('')
  const [photoFiles, setPhotoFiles] = useState({})
  const [selectedListing, setSelectedListing] = useState('')
  const [editingDraft, setEditingDraft] = useState(null)
  const [deleteDraftId, setDeleteDraftId] = useState('')
  const [draftDeleteError, setDraftDeleteError] = useState('')
  const [seoPreview, setSeoPreview] = useState(null)
  const [seoChoice, setSeoChoice] = useState('recommended')
  const [seoValidation, setSeoValidation] = useState([])
  const [seoTitleValue, setSeoTitleValue] = useState('')
  const [seoDescriptionValue, setSeoDescriptionValue] = useState('')
  const [revisionSeoChoice, setRevisionSeoChoice] = useState('recommended')
  const [revisionSeoTitleValue, setRevisionSeoTitleValue] = useState('')
  const [revisionSeoDescriptionValue, setRevisionSeoDescriptionValue] = useState('')
  const [revisionSeoPreview, setRevisionSeoPreview] = useState(null)
  const [revisionSeoIssues, setRevisionSeoIssues] = useState([])
  const [attributeChoices, setAttributeChoices] = useState({})
  const seoPreviewRequest = useRef(0)
  const mainCategoryRequest = useRef(0)

  const showListingError = useCallback((cause, context = 'listing.save') => {
    const result = humanizeError(cause, context)
    setError(result.message || result.title)
    toast.fromError(cause, context)
  }, [toast])
  const subCategoryRequest = useRef(0)
  const submitListingOnce = useRef(createSingleFlight()).current
  const pendingDraft = useRef({ id: '' })
  const photoInputs = useRef({})
  const photoPreviewTokens = useRef({})

  useEffect(() => () => {
    photoPreviewTokens.current = {}
  }, [])

  function choosePhoto(slot, event) {
    const file = event.currentTarget.files?.[0]
    const previewToken = Symbol(slot)
    photoPreviewTokens.current[slot] = previewToken
    if (!file) {
      setPhotoFiles((current) => ({ ...current, [slot]: null }))
      return
    }
    const previewUnavailable = !isPreviewableImage(file)
    setPhotoFiles((current) => ({ ...current, [slot]: { file, previewUrl: '', previewUnavailable } }))
    if (previewUnavailable) return

    blobToDataUrl(file).then((previewUrl) => {
      if (photoPreviewTokens.current[slot] !== previewToken) return
      setPhotoFiles((current) => current[slot]?.file === file
        ? { ...current, [slot]: { file, previewUrl, previewUnavailable: false } }
        : current)
    }).catch(() => {
      if (photoPreviewTokens.current[slot] !== previewToken) return
      setPhotoFiles((current) => current[slot]?.file === file
        ? { ...current, [slot]: { file, previewUrl: '', previewUnavailable: true } }
        : current)
    })
  }

  function removePhoto(slot) {
    photoPreviewTokens.current[slot] = null
    if (photoInputs.current[slot]) photoInputs.current[slot].value = ''
    setPhotoFiles((current) => ({ ...current, [slot]: null }))
  }

  async function refresh() {
    const result = await api.getMyListings()
    setListings(result)
    const history = await Promise.all(result.filter((item) => item.published_at).map(async (item) => [item.id, await api.getListingRevisions(item.id)]))
    setRevisions(Object.fromEntries(history))
  }

  function openDraftEditor(item) {
    if (item.status !== 'draft') return
    setEditingDraft({
      id: item.id,
      title: item.title || '',
      mainCategoryId: item.main_category_id || '',
      subCategoryId: item.sub_category_id || '',
      sizeOptionId: item.size_option_id || '',
      condition: item.condition || '',
      replicaDisclosure: item.replica_disclosure || '',
      askingPrice: item.asking_price || '',
      description: item.description || '',
      embellishmentDetail: item.embellishment_detail || '',
      seoChoice: item.seo_choice || 'recommended',
      seoTitle: item.seo_title || '',
      seoDescription: item.seo_description || '',
      color: item.color || '',
      fabricMaterial: item.fabric_material || '',
      brand: item.brand || '',
    })
  }

  async function saveDraft(event) {
    event.preventDefault()
    if (!editingDraft) return
    setBusy(true)
    setError('')
    setMessage('')
    const form = new FormData(event.currentTarget)
    const patch = {
      title: String(form.get('title') || ''),
      mainCategoryId: String(form.get('mainCategoryId') || ''),
      subCategoryId: String(form.get('subCategoryId') || ''),
      sizeOptionId: String(form.get('sizeOptionId') || '') || null,
      condition: String(form.get('condition') || ''),
      replicaDisclosure: String(form.get('replicaDisclosure') || ''),
      askingPrice: form.get('askingPrice') ? Number(form.get('askingPrice')) : null,
      description: String(form.get('description') || ''),
      embellishmentDetail: String(form.get('embellishmentDetail') || ''),
      seoChoice: String(form.get('seoChoice') || 'recommended'),
      seoTitle: String(form.get('seoTitle') || ''),
      seoDescription: String(form.get('seoDescription') || ''),
      color: String(form.get('color') || ''),
      fabricMaterial: String(form.get('fabricMaterial') || ''),
      brand: String(form.get('brand') || ''),
    }
    try {
      await api.updateListing(editingDraft.id, patch)
      setMessage('Draft updated.')
      toast.success('Saved as draft')
      setEditingDraft(null)
      await refresh()
    } catch (cause) {
      const result = humanizeError(cause, 'listing.save')
      const code = cause?.payload?.code
      const inlineValidation = code === 'validation_failed' || cause?.status === 400 || cause?.status === 422
      if (inlineValidation) setError(result.message || result.title)
      else {
        setError('')
        toast.fromError(cause, 'listing.save')
      }
    } finally {
      setBusy(false)
    }
  }

  async function deleteDraft(id) {
    setBusy(true)
    setDraftDeleteError('')
    try {
      await api.deleteListing(id)
      setDeleteDraftId('')
      setEditingDraft((current) => current?.id === id ? null : current)
      setMessage('Draft deleted.')
      toast.success('Draft deleted')
      await refresh()
    } catch (cause) {
      const result = humanizeError(cause, 'listing.delete')
      const code = cause?.payload?.code
      const inlineValidation = code === 'validation_failed' || cause?.status === 400 || cause?.status === 422
      if (inlineValidation) setDraftDeleteError(result.message || result.title)
      else {
        setDraftDeleteError('')
        toast.fromError(cause, 'listing.delete')
      }
    } finally {
      setBusy(false)
    }
  }

  async function submitDraft(listingId) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await api.submitListing(listingId)
      setMessage('Draft submitted to the moderation queue.')
      await refresh()
    } catch (cause) {
      showListingError(cause, 'listing.submit')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    let active = true
    api.getMainCategories().then((items) => {
      if (!active) return
      setCategories(items)
      setCategoriesState(items.length ? 'ready' : 'empty')
    }).catch((cause) => {
      if (!active) return
      setCategoryError(humanizeError(cause, 'listing.save').message || humanizeError(cause, 'listing.save').title)
      setCategoriesState('error')
    })
    return () => { active = false }
  }, [categoryRetry])

  useEffect(() => {
    const draftId = new URLSearchParams(window.location.search).get('draft')
    if (!draftId || editingDraft) return
    const draft = listings.find((item) => item.id === draftId && item.status === 'draft')
    if (draft) openDraftEditor(draft)
  }, [listings, editingDraft])

  useEffect(() => {
    let active = true
    Promise.all([
      api.getConditionTypes(), api.getMyListings(),
      api.getManagedAttributes('color'), api.getManagedAttributes('fabric'), api.getManagedAttributes('brand'),
    ])
      .then(async ([conditionList, own, colors, fabrics, brands]) => {
        if (!active) return
        setConditions(conditionList)
        setManagedAttributes({ color: colors, fabric: fabrics, brand: brands })
        setListings(own)
        const history = await Promise.all(own.filter((item) => item.published_at).map(async (item) => [item.id, await api.getListingRevisions(item.id)]))
        if (active) setRevisions(Object.fromEntries(history))
      }).catch((cause) => { if (active) showListingError(cause, 'listing.save') })
    return () => { active = false }
  }, [showListingError])

  function retryCategories() {
    setCategoriesState('loading')
    setCategoryError('')
    setCategoryRetry((value) => value + 1)
  }

  async function chooseMainCategory(id) {
    const requestId = ++mainCategoryRequest.current
    setSelectedMainCategoryId(id)
    setSelectedSubCategoryId('')
    setSubCategories([])
    setSubCategoriesState(id ? 'loading' : 'idle')
    setSubCategoryError('')
    setFields([])
    setSizeSystem('')
    setSizeOptions([])
    setSizeOptionsState('idle')
    setSizeOptionsError('')
    if (!id) return
    try {
      const items = await api.getSubCategories(id)
      if (requestId !== mainCategoryRequest.current) return
      setSubCategories(items)
      setSubCategoriesState(items.length ? 'ready' : 'empty')
    } catch (cause) {
      if (requestId !== mainCategoryRequest.current) return
      setSubCategoryError(humanizeError(cause, 'listing.save').message || humanizeError(cause, 'listing.save').title)
      setSubCategoriesState('error')
    }
  }

  async function chooseSubCategory(id) {
    const requestId = ++subCategoryRequest.current
    setSelectedSubCategoryId(id)
    setFields([])
    setSizeSystem('')
    setSizeOptions([])
    setSizeOptionsState('idle')
    setSizeOptionsError('')
    if (!id) return
    setSizeOptionsState('loading')
    setError('')
    const [fieldsResult, sizesResult] = await Promise.allSettled([
      api.getMeasurementFields(id),
      api.getSizeOptions(id),
    ])
    if (requestId !== subCategoryRequest.current) return
    if (fieldsResult.status === 'fulfilled') setFields(fieldsResult.value)
    else {
      const result = humanizeError(fieldsResult.reason, 'listing.save')
      setError(result.message || result.title)
      toast.fromError(fieldsResult.reason, 'listing.save')
    }
    if (sizesResult.status === 'fulfilled') {
      setSizeSystem(sizesResult.value.sizeSystem)
      setSizeOptions(sizesResult.value.options)
      setSizeOptionsState('ready')
    } else {
      const result = humanizeError(sizesResult.reason, 'listing.save')
      setSizeOptionsError(result.message || result.title)
      toast.fromError(sizesResult.reason, 'listing.save')
      setSizeOptionsState('error')
    }
  }

  function createAndSubmit(event) {
    event.preventDefault()
    const formElement = event.currentTarget
    return submitListingOnce(() => createListingOnce(formElement))
  }

  async function createListingOnce(formElement) {
    const form = new FormData(formElement)
    const selectedSeoChoice = form.get('seoChoice') || 'recommended'
    const seoIssues = selectedSeoChoice === 'custom' ? getSeoValidation({
      title: String(form.get('seoTitle') || ''),
      description: String(form.get('seoDescription') || ''),
      condition: String(form.get('condition') || ''),
      required: true,
    }) : []
    setSeoValidation(seoIssues)
    if (seoIssues.length) return
    setBusy(true); setError(''); setMessage('')
    const measurements = fields.flatMap((field) => {
      const value = String(form.get(`measurement:${field.id}`) || '').trim()
      return value ? [{ fieldDefId: field.id, value: Number(value) }] : []
    })
    function managedValue(type, idField, valueField) {
      const selected = String(form.get(`${type}Choice`) || '')
      if (selected === 'custom') {
        const custom = String(form.get(`${type}Custom`) || '').trim()
        return custom ? { [valueField]: custom } : {}
      }
      return selected ? { [idField]: selected } : {}
    }
    const input = withSizeOption({
      title: form.get('title'), mainCategoryId: form.get('mainCategoryId'), subCategoryId: form.get('subCategoryId'),
      condition: form.get('condition'), askingPrice: Number(form.get('askingPrice')),
      description: form.get('description') || undefined,
      replicaDisclosure: form.get('replicaDisclosure') || undefined,
      ...managedValue('fabric', 'fabricId', 'fabricMaterial'),
      ...managedValue('brand', 'brandId', 'brand'),
      ...managedValue('color', 'colorId', 'color'),
      embellishmentDetail: form.get('embellishmentDetail') || undefined,
      seoChoice: selectedSeoChoice,
      ...(selectedSeoChoice === 'custom' ? {
        seoTitle: form.get('seoTitle'),
        seoDescription: form.get('seoDescription'),
      } : {}),
      measurements,
    }, String(form.get('sizeOptionId') || ''))
    try {
      const listing = await api.createListing(input)
      pendingDraft.current = { id: listing.id }
      setDraftId(listing.id)
      setSeoPreview(listing.seo)
      for (const [slot, label] of SLOT_LABELS) {
        const file = photoFiles[slot]?.file
        if (!(file instanceof File) || !file.size) continue
        setUploadState(`Uploading ${label}…`)
        await api.uploadListingImage(listing.id, slot, file)
      }
      setUploadState('Waiting for photo processing…')
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const own = await api.getMyListings()
        const current = own.find((item) => item.id === listing.id)
        const required = current?.photos?.filter((photo) => ['front', 'back', 'other'].includes(photo.slot)) || []
        if (required.length === 3 && required.every((photo) => photo.processingState === 'ready')) break
        await new Promise((resolve) => window.setTimeout(resolve, 1000))
      }
      await api.submitListing(listing.id)
      pendingDraft.current = { id: '' }
      setDraftId('')
      formElement.reset()
      setSelectedMainCategoryId('')
      setSelectedSubCategoryId('')
      setSelectedCondition('')
      setSubCategories([])
      setSubCategoriesState('idle')
      setFields([])
      setSizeSystem('')
      setSizeOptions([])
      setSizeOptionsState('idle')
      setAttributeChoices({})
      setSeoChoice('recommended')
      setSeoValidation([])
      setSeoTitleValue('')
      setSeoDescriptionValue('')
      setUploadState('')
      setMessage('Listing submitted to the moderation queue.')
      photoUrls.current.forEach((url) => URL.revokeObjectURL(url))
      photoUrls.current.clear()
      setPhotoFiles({})
      await refresh()
    } catch (cause) {
      showListingError(cause, 'listing.submit')
      if (pendingDraft.current.id) {
        setMessage(`Draft ${pendingDraft.current.id} was saved. Check My listings before starting another listing; this form cannot resume an incomplete upload.`)
        try {
          await refresh()
        } catch (refreshError) {
          const result = humanizeError(refreshError, 'listing.save')
          setError((current) => `${current} Listing refresh failed: ${result.message || result.title}`)
          toast.fromError(refreshError, 'listing.save')
          setMessage(`Draft ${pendingDraft.current.id} was saved, but the listing list could not be refreshed. Refresh My listings before starting another listing.`)
        }
      }
    } finally { setBusy(false); setUploadState('') }
  }

  async function previewSeo(formElement) {
    const requestId = ++seoPreviewRequest.current
    const form = new FormData(formElement)
    function selectedAttribute(type) {
      const selected = String(form.get(`${type}Choice`) || '')
      if (selected === 'custom') return String(form.get(`${type}Custom`) || '').trim() || undefined
      return managedAttributes[type].find((item) => item.id === selected)?.value
    }
    const details = {
      condition: form.get('condition'),
      subCategoryId: form.get('subCategoryId'),
      color: selectedAttribute('color'),
      fabricMaterial: selectedAttribute('fabric'),
      brand: selectedAttribute('brand'),
    }
    setError('')
    try {
      const result = await api.getSeoRecommendation(details)
      if (requestId === seoPreviewRequest.current) setSeoPreview(result)
    } catch (cause) {
      if (requestId === seoPreviewRequest.current) showListingError(cause, 'listing.save')
    }
  }

  function updateSeoValidation(event) {
    const form = new FormData(event.currentTarget)
    const selected = String(form.get('seoChoice') || 'recommended')
    setSeoChoice(selected)
    setSeoTitleValue(String(form.get('seoTitle') || ''))
    setSeoDescriptionValue(String(form.get('seoDescription') || ''))
    setSeoValidation(selected === 'custom' ? getSeoValidation({
      title: String(form.get('seoTitle') || ''),
      description: String(form.get('seoDescription') || ''),
      condition: String(form.get('condition') || ''),
      required: true,
    }) : [])
  }

  async function createRevision(event) {
    event.preventDefault()
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    const selected = listings.find((item) => item.id === selectedListing)
    const seoChoice = form.get('revisionSeoChoice') || 'recommended'
    const issues = seoChoice === 'custom' ? getSeoValidation({
      title: String(form.get('revisionSeoTitle') || ''),
      description: String(form.get('revisionSeoDescription') || ''),
      condition: String(selected?.condition || ''),
      required: true,
    }) : []
    setRevisionSeoIssues(issues)
    if (issues.length) return
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await api.submitListingRevision(selectedListing, {
        title: form.get('revisionTitle') || undefined,
        description: form.get('revisionDescription') || undefined,
        askingPrice: form.get('revisionPrice') ? Number(form.get('revisionPrice')) : undefined,
        seoChoice,
        ...(seoChoice === 'custom' ? {
          seoTitle: form.get('revisionSeoTitle'),
          seoDescription: form.get('revisionSeoDescription'),
        } : {}),
      })
      setMessage(`Revision ${result.id} is awaiting moderation.`)
      formElement.reset()
      await refresh()
    } catch (cause) { showListingError(cause, 'listing.save') }
    finally { setBusy(false) }
  }

  function updateRevisionSeoValidation(event) {
    const form = new FormData(event.currentTarget)
    const selectedChoice = String(form.get('revisionSeoChoice') || 'recommended')
    setRevisionSeoChoice(selectedChoice)
    setRevisionSeoTitleValue(String(form.get('revisionSeoTitle') || ''))
    setRevisionSeoDescriptionValue(String(form.get('revisionSeoDescription') || ''))
    const selected = listings.find((item) => item.id === selectedListing)
    setRevisionSeoIssues(selectedChoice === 'custom' ? getSeoValidation({
      title: String(form.get('revisionSeoTitle') || ''),
      description: String(form.get('revisionSeoDescription') || ''),
      condition: String(selected?.condition || ''),
      required: true,
    }) : [])
  }

  async function previewRevisionSeo() {
    const selected = listings.find((item) => item.id === selectedListing)
    if (!selected) return
    setError('')
    try {
      setRevisionSeoPreview(await api.getSeoRecommendation({
        condition: selected.condition,
        subCategoryId: selected.sub_category_id,
        color: selected.color || undefined,
        fabricMaterial: selected.fabric_material || undefined,
        brand: selected.brand || undefined,
      }))
    } catch (cause) {
      showListingError(cause, 'listing.save')
    }
  }

  async function withdraw(revisionId) {
    setBusy(true); setError(''); setMessage('')
    try { await api.withdrawListingRevision(revisionId); setMessage('Pending revision withdrawn.'); await refresh() }
    catch (cause) { showListingError(cause, 'listing.save') }
    finally { setBusy(false) }
  }

  const filteredListings = filterSellerListings(listings, listingStatus)
  const statusCounts = {
    all: listings.length,
    draft: listings.filter((item) => item.status === 'draft').length,
    review: listings.filter((item) => item.status === 'pending_review').length,
    live: listings.filter((item) => ['published', 'live'].includes(item.status)).length,
    sold: listings.filter((item) => item.status === 'sold').length,
    changes: listings.filter((item) => ['rejected', 'unpublished'].includes(item.status)).length,
  }

  function changeListingStatus(status) {
    setListingStatus(status)
    const params = new URLSearchParams(window.location.search)
    if (status === 'all') params.delete('status')
    else params.set('status', status)
    const nextUrl = `${window.location.pathname}${params.toString() ? `?${params}` : ''}${window.location.hash}`
    window.history.replaceState({}, '', nextUrl)
  }

  return (
    <WorkspaceFrame onSignOut={onSignOut}>
      <section className={`listing-panel seller-create-panel${createOpen ? ' is-open' : ''}`}>
        <button className="seller-create-toggle" type="button" aria-expanded={createOpen} aria-controls="create-listing-form" onClick={() => setCreateOpen((open) => !open)}>{createOpen ? 'Close form' : 'New listing'}</button>
        <p className="eyebrow">Seller studio</p>
        <h1 className="seller-create-heading">Create a listing</h1>
        <h1 className="seller-listings-heading">My listings</h1>
        <p>Fill the required photo slots, wait for processing, then submit the listing for review.</p>
        <ErrorMessage>{error}</ErrorMessage>{message && <p role="status">{message}</p>}{uploadState && <p role="status">{uploadState}</p>}
        <div id="create-listing-form" className="seller-create-form-wrapper">
        <form id="create-listing" className="listing-form" onSubmit={createAndSubmit} onChange={updateSeoValidation}>
          <fieldset className="listing-form-fields" disabled={Boolean(draftId)}>
          <legend>Listing details, measurements, and photos</legend>
          <section className="listing-form-section" aria-labelledby="listing-details-heading">
          <h2 id="listing-details-heading">1. Listing details</h2>
          <label>Title<input name="title" required maxLength="150" /></label>
          <label>Main category
            <select name="mainCategoryId" value={selectedMainCategoryId} required disabled={categoriesState !== 'ready'} onChange={(event) => chooseMainCategory(event.target.value)}>
              <option value="">{categoriesState === 'loading' ? 'Loading categories…' : categoriesState === 'ready' ? 'Choose a category' : categoriesState === 'empty' ? 'No categories yet' : 'Categories unavailable'}</option>
              {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          {categoriesState === 'loading' && <p role="status">Loading categories…</p>}
          {(categoriesState === 'empty' || categoriesState === 'error') && <>
            <p className="workspace-error" role="alert">{categoriesState === 'empty' ? 'No categories yet.' : `We could not load categories. ${categoryError}`}</p>
            <button className="text-button" type="button" onClick={retryCategories}>Retry categories</button>
          </>}
          <label>Sub-category
            <select name="subCategoryId" value={selectedSubCategoryId} required disabled={subCategoriesState !== 'ready'} onChange={(event) => chooseSubCategory(event.target.value)}>
              <option value="">{!selectedMainCategoryId ? 'Choose a main category first' : subCategoriesState === 'loading' ? 'Loading sub-categories…' : subCategoriesState === 'ready' ? 'Choose a sub-category' : subCategoriesState === 'empty' ? 'No sub-categories yet' : 'Sub-categories unavailable'}</option>
              {subCategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          {selectedMainCategoryId && subCategoriesState === 'loading' && <p role="status">Loading sub-categories…</p>}
          {selectedMainCategoryId && (subCategoriesState === 'empty' || subCategoriesState === 'error') && <>
            <p className="workspace-error" role="alert">{subCategoriesState === 'empty' ? 'No sub-categories yet.' : `We could not load sub-categories. ${subCategoryError}`}</p>
            <button className="text-button" type="button" onClick={() => chooseMainCategory(selectedMainCategoryId)}>Retry sub-categories</button>
          </>}
          <label>Condition
            <select name="condition" value={selectedCondition} required onChange={(event) => setSelectedCondition(event.target.value)}>
              <option value="">Choose condition</option>{conditions.map((item) => <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>)}
            </select>
          </label>
          <label>Price (PKR)<input type="number" name="askingPrice" min="0.01" step="0.01" required /></label>
          <label>Description<textarea name="description" rows="3" /></label>
          </section>
          <section className="listing-form-section" aria-labelledby="listing-size-heading">
          <h2 id="listing-size-heading">2. Size and attributes</h2>
          {selectedSubCategoryId && sizeOptionsState === 'loading' && <p role="status">Loading size options…</p>}
          {selectedSubCategoryId && sizeOptionsState === 'error' && <>
            <p className="workspace-error" role="alert">We could not load size options. {sizeOptionsError}</p>
            <button className="text-button" type="button" onClick={() => chooseSubCategory(selectedSubCategoryId)}>Retry size options</button>
          </>}
          {sizeOptionsState === 'ready' && sizeSystem !== 'none' && sizeOptions.length > 0 && <>
            <label>Size
              <select name="sizeOptionId" required={isSizeRequired(sizeSystem, selectedCondition)}>
                <option value="">Choose a size</option>
                {sizeSystem === 'kids' ? <>
                  {sizeOptions.some((option) => /months?|years?/i.test(option.label)) && <optgroup label="Age">
                    {sizeOptions.filter((option) => /months?|years?/i.test(option.label)).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                  </optgroup>}
                  {sizeOptions.some((option) => !/months?|years?/i.test(option.label)) && <optgroup label="Numeric">
                    {sizeOptions.filter((option) => !/months?|years?/i.test(option.label)).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                  </optgroup>}
                </> : sizeOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            {sizeSystem === 'kids' && <p className="form-hint">Use your child's age or chest size.</p>}
          </>}
          {sizeOptionsState === 'ready' && isSizeRequired(sizeSystem, selectedCondition) && sizeOptions.length === 0 && <>
            <p className="workspace-error" role="alert">No size options are available for this sub-category.</p>
            <button className="text-button" type="button" onClick={() => chooseSubCategory(selectedSubCategoryId)}>Retry size options</button>
          </>}
          {[
            ['color', 'Color'],
            ['brand', 'Brand'],
            ['fabric', 'Fabric / material'],
          ].map(([type, label]) => (
            <div className="managed-attribute-field" key={type}>
              <label>{label}<select name={`${type}Choice`} value={attributeChoices[type] || ''} onChange={(event) => setAttributeChoices((current) => ({ ...current, [type]: event.target.value }))}><option value="">Choose {label.toLowerCase()}</option>{managedAttributes[type].map((item) => <option key={item.id} value={item.id}>{item.value}</option>)}<option value="custom">Enter a custom value</option></select></label>
              {attributeChoices[type] === 'custom' && <>
                <label className="custom-attribute-input">Custom {label.toLowerCase()}<input name={`${type}Custom`} maxLength={type === 'color' ? 50 : 100} required /></label>
                <p className="form-hint">This custom value will be shown as pending approval and join catalog filters only after approval.</p>
              </>}
            </div>
          ))}
          <label>Embellishment detail<input name="embellishmentDetail" /></label>
          <label>Replica disclosure<textarea name="replicaDisclosure" rows="2" /></label>
          </section>
          <section className="listing-form-section" aria-labelledby="listing-seo-heading">
          <h2 id="listing-seo-heading">3. Listing text</h2>
          <fieldset><legend>Search title and description</legend>
            <p>The recommendation is built from your seller details (condition, sub-category, color, fabric, brand, and seller city). You can use it or write your own text for moderation.</p>
            <button className="text-button" type="button" onClick={(event) => previewSeo(event.currentTarget.form)}>Preview recommendation</button>
            {seoPreview && <div className="seo-recommendation" role="status"><strong>Recommendation built from your seller details</strong><p>{seoPreview.recommendation.title}</p><p>{seoPreview.recommendation.description}</p><small>{seoPreview.note}</small></div>}
            <label><input type="radio" name="seoChoice" value="recommended" checked={seoChoice === 'recommended'} onChange={() => { setSeoChoice('recommended'); setSeoValidation([]) }} /> Use recommendation</label>
            <label><input type="radio" name="seoChoice" value="custom" checked={seoChoice === 'custom'} onChange={() => setSeoChoice('custom')} /> Write my own text</label>
            {seoChoice === 'custom' && <>
              <label>My SEO title<input name="seoTitle" value={seoTitleValue} onChange={(event) => setSeoTitleValue(event.target.value)} maxLength="60" aria-describedby="seo-title-count" /><small id="seo-title-count">{seoTitleValue.length}/60 characters.</small></label>
              <label>My SEO description<textarea name="seoDescription" value={seoDescriptionValue} onChange={(event) => setSeoDescriptionValue(event.target.value)} maxLength="155" rows="2" aria-describedby="seo-description-count" /><small id="seo-description-count">{seoDescriptionValue.length}/155 characters. Do not include a price.</small></label>
              {seoValidation.length > 0 && <ul className="seo-validation" role="alert">{seoValidation.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
            </>}
          </fieldset>
          </section>
          {fields.length > 0 && <fieldset className="listing-form-measurements"><legend>4. Measurements</legend>{fields.map((field) => <label key={field.id}>{field.field_name}{field.required ? ' *' : ''}{field.unit ? ` (${field.unit})` : ''}<input name={`measurement:${field.id}`} type="number" min="0" step="0.01" required={field.required} /></label>)}</fieldset>}
          <fieldset className="listing-photo-fieldset"><legend>5. Photos</legend>
            <p className="form-hint">Add clear photos. Front, back, and one detail photo are required; the remaining slots are optional.</p>
            <div className="listing-photo-grid">{SLOT_LABELS.map(([slot, label]) => {
              const photo = photoFiles[slot]
              return <article className={`listing-photo-tile${photo ? ' has-preview' : ''}`} key={slot}>
                <label htmlFor={`listing-photo-${slot}`}>
                  <span>{label}</span>
                  <input
                    ref={(element) => { photoInputs.current[slot] = element }}
                    id={`listing-photo-${slot}`}
                    name={`photo:${slot}`}
                    type="file"
                    accept="image/jpeg,image/png"
                    required={!slot.startsWith('optional')}
                    onChange={(event) => choosePhoto(slot, event)}
                  />
                </label>
                {photo?.previewUrl && <img src={photo.previewUrl} alt={`${label} preview`} />}
                {photo && !photo.previewUrl && <span role="status">{photo.previewUnavailable ? 'Preview unavailable' : 'Preparing preview…'}</span>}
                {photo && <button className="text-button" type="button" onClick={() => removePhoto(slot)}>Remove photo</button>}
              </article>
            })}</div>
          </fieldset>
          </fieldset>
          <button className="button button-primary" disabled={busy || Boolean(draftId) || categoriesState !== 'ready' || subCategoriesState !== 'ready' || !selectedSubCategoryId || sizeOptionsState !== 'ready' || (isSizeRequired(sizeSystem, selectedCondition) && sizeOptions.length === 0)}>{busy ? 'Working…' : draftId ? 'Draft saved — check My listings' : 'Create and submit'}</button>
        </form>
        </div>
      </section>

      <section className="listing-panel seller-listings-panel" aria-labelledby="seller-list-panel-title"><p className="eyebrow">Seller studio</p><h2 id="seller-list-panel-title" className="seller-list-panel-heading">My listings</h2>
        <button className="text-button" type="button" onClick={() => refresh().catch((cause) => { setError(humanizeError(cause, 'listing.save').message || humanizeError(cause, 'listing.save').title); toast.fromError(cause, 'listing.save') })}>Refresh</button>
        <div className="seller-listing-status-chips" aria-label="Listing status filters">
          {[['all','All'],['draft','Drafts'],['review','In review'],['live','Live'],['sold','Sold'],['changes','Changes requested']].map(([status, label]) => (
            <button type="button" key={status} aria-pressed={listingStatus === status} onClick={() => changeListingStatus(status)}>
              {label} [{statusCounts[status]}]
            </button>
          ))}
        </div>
        {filteredListings.length === 0 ? <p>No listings match this status.</p> : <ul className="workspace-list">{filteredListings.map((item) => {
          const pending = (revisions[item.id] || []).find((revision) => revision.status === 'pending_review')
          return <li key={item.id} className="seller-listing-row">
            {item.coverImageUrl || item.images?.[0]?.image_url
              ? <img className="seller-row-photo" src={item.coverImageUrl || item.images[0].image_url} alt="" width="56" height="56" />
              : <span className="seller-row-photo-placeholder" aria-label="No photo" />}
            <strong>{item.title}</strong>
            <span className={`seller-status seller-status-${item.status}`}>{sellerStatusLabel(item.status)}</span>
            <span>{formatSellerPrice(item.asking_price)}</span>
            <span className="seller-photo-checklist">{['front', 'back', 'other'].map((slot) => {
              const photo = item.photos?.find((current) => current.slot === slot)
              const ready = photo?.processingState === 'ready'
              const label = slot === 'other' ? 'Detail' : slot[0].toUpperCase() + slot.slice(1)
              return <span key={slot}>{label}: {ready ? 'Ready' : photo?.processingState || 'Missing'}</span>
            })}</span>
            {item.published_at && <button className="text-button" type="button" onClick={() => {
              setSelectedListing(item.id)
              setRevisionSeoChoice(item.seo_choice || 'recommended')
              setRevisionSeoTitleValue(item.seo_title || '')
              setRevisionSeoDescriptionValue(item.seo_description || '')
              setRevisionSeoIssues([])
            }}>Edit published content</button>}
            {item.status === 'draft' && <button className="text-button" type="button" disabled={busy} onClick={() => submitDraft(item.id)}>Submit for review</button>}
            {item.status === 'draft' && <button className="text-button" type="button" disabled={busy} onClick={() => openDraftEditor(item)}>Edit draft</button>}
            {item.status === 'draft' && <button className="text-button" type="button" disabled={busy} onClick={() => { setDeleteDraftId(item.id); setDraftDeleteError('') }}>Delete draft</button>}
            {item.status === 'draft' && deleteDraftId === item.id && (
              <div className="seller-delete-confirm" role="group" aria-label="Confirm draft deletion">
                <p>Delete this draft permanently?</p>
                {draftDeleteError && <p className="workspace-error" role="alert">{draftDeleteError}</p>}
                <button className="button button-secondary" type="button" disabled={busy} onClick={() => deleteDraft(item.id)}>Confirm delete</button>
                <button className="text-button" type="button" disabled={busy} onClick={() => { setDeleteDraftId(''); setDraftDeleteError('') }}>Cancel</button>
              </div>
            )}
            {item.published_at && <a className="text-button" href={`/listing/${encodeURIComponent(item.canonicalKey || item.id)}`}>View live</a>}
            {pending && <button className="text-button" type="button" disabled={busy} onClick={() => withdraw(pending.id)}>Withdraw pending revision</button>}
          </li>
        })}</ul>}
        {editingDraft && (
          <form id="edit-draft" className="listing-form" onSubmit={saveDraft}>
            <h3>Edit draft</h3>
            <p>Photo management is not available here. Existing photos cannot be changed in this draft editor.</p>
            <label>Title<input name="title" required maxLength="150" defaultValue={editingDraft.title} /></label>
            <label>Main category ID<input name="mainCategoryId" required defaultValue={editingDraft.mainCategoryId} /></label>
            <label>Sub-category ID<input name="subCategoryId" required defaultValue={editingDraft.subCategoryId} /></label>
            <label>Size option ID<input name="sizeOptionId" defaultValue={editingDraft.sizeOptionId} /></label>
            <label>Condition<input name="condition" required defaultValue={editingDraft.condition} /></label>
            <label>Replica disclosure<input name="replicaDisclosure" defaultValue={editingDraft.replicaDisclosure} /></label>
            <label>Asking price<input name="askingPrice" type="number" min="0.01" step="0.01" required defaultValue={editingDraft.askingPrice} /></label>
            <label>Description<textarea name="description" defaultValue={editingDraft.description} /></label>
            <label>Embellishment detail<input name="embellishmentDetail" defaultValue={editingDraft.embellishmentDetail} /></label>
            <label>Color<input name="color" defaultValue={editingDraft.color} /></label>
            <label>Fabric<input name="fabricMaterial" defaultValue={editingDraft.fabricMaterial} /></label>
            <label>Brand<input name="brand" defaultValue={editingDraft.brand} /></label>
            <fieldset><legend>Search title and description</legend>
              <label><input type="radio" name="seoChoice" value="recommended" defaultChecked={editingDraft.seoChoice !== 'custom'} /> Use recommendation</label>
              <label><input type="radio" name="seoChoice" value="custom" defaultChecked={editingDraft.seoChoice === 'custom'} /> Write my own text</label>
              <label>SEO title<input name="seoTitle" maxLength="60" defaultValue={editingDraft.seoTitle} /></label>
              <label>SEO description<textarea name="seoDescription" maxLength="155" defaultValue={editingDraft.seoDescription} /></label>
            </fieldset>
            <button className="button button-primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save draft'}</button>
            <button className="text-button" type="button" disabled={busy} onClick={() => setEditingDraft(null)}>Cancel</button>
          </form>
        )}
        {selectedListing && (() => {
          return <form className="listing-form" onSubmit={createRevision} onChange={updateRevisionSeoValidation}><h3>Change listing details</h3><label>New title<input name="revisionTitle" /></label><label>New price (optional)<input name="revisionPrice" type="number" min="0.01" step="0.01" /></label><label>New description<textarea name="revisionDescription" /></label>
            <fieldset><legend>Search title and description</legend>
              <p>The recommendation is based on the listing's structured details and seller city. SEO changes are reviewed with the rest of the revision.</p>
              <button className="text-button" type="button" onClick={previewRevisionSeo}>Preview recommendation</button>
              {revisionSeoPreview && <div className="seo-recommendation" role="status"><strong>Recommendation built from your seller details</strong><p>{revisionSeoPreview.recommendation.title}</p><p>{revisionSeoPreview.recommendation.description}</p><small>{revisionSeoPreview.note}</small></div>}
              <label><input type="radio" name="revisionSeoChoice" value="recommended" checked={revisionSeoChoice === 'recommended'} onChange={() => { setRevisionSeoChoice('recommended'); setRevisionSeoIssues([]) }} /> Use recommendation</label>
              <label><input type="radio" name="revisionSeoChoice" value="custom" checked={revisionSeoChoice === 'custom'} onChange={() => setRevisionSeoChoice('custom')} /> Write my own text</label>
              {revisionSeoChoice === 'custom' && <>
                <label>My SEO title<input name="revisionSeoTitle" value={revisionSeoTitleValue} onChange={(event) => setRevisionSeoTitleValue(event.target.value)} maxLength="60" /><small>{revisionSeoTitleValue.length}/60 characters.</small></label>
                <label>My SEO description<textarea name="revisionSeoDescription" value={revisionSeoDescriptionValue} onChange={(event) => setRevisionSeoDescriptionValue(event.target.value)} maxLength="155" rows="2" /><small>{revisionSeoDescriptionValue.length}/155 characters. Do not include a price.</small></label>
                {revisionSeoIssues.length > 0 && <ul className="seo-validation" role="alert">{revisionSeoIssues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
              </>}
            </fieldset>
            <button className="button button-primary" disabled={busy}>Submit change</button><button className="text-button" type="button" onClick={() => setSelectedListing('')}>Cancel</button></form>
        })()}
      </section>
    </WorkspaceFrame>
  )
}

export default ProtectedWorkspace
