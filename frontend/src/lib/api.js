import { isValidPositiveChargebackAmount } from './admin.js'
import { discoveryCache } from './discoveryCache.js'
import { blobToDataUrl } from './imageData.js'

export const DEV_FAKES_BANNER = Boolean(import.meta.env?.DEV && import.meta.env?.VITE_DEV_FAKES === '1')
let accessTokenInMemory = null
const AUTHORIZATION_HEADER = 'Authorization'

export function resolveApiBaseUrl({
  configuredBaseUrl = import.meta.env?.VITE_API_BASE_URL,
  development = Boolean(import.meta.env?.DEV),
  production = Boolean(import.meta.env?.PROD),
  location = globalThis.location,
} = {}) {
  const configured = typeof configuredBaseUrl === 'string' ? configuredBaseUrl.trim() : configuredBaseUrl
  if (configured) {
    if (production && configured !== '/api') {
      let parsed
      try { parsed = new URL(configured) } catch {
        throw new Error('VITE_API_BASE_URL must be /api or an absolute HTTPS URL in production.')
      }
      if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) {
        throw new Error('VITE_API_BASE_URL must be /api or an absolute HTTPS URL in production.')
      }
    }
    return configured
  }
  if (production) throw new Error('VITE_API_BASE_URL must be /api or an absolute HTTPS URL in production.')
  if (development) {
    if (!location?.hostname) throw new Error('The development API base requires the page hostname.')
    return `http://${location.hostname}:3000/api`
  }
  return 'http://127.0.0.1:3000/api'
}

export class ApiError extends Error {
  constructor(status) {
    super(`The API request failed with status ${status}.`)
    this.name = 'ApiError'
    this.status = status
  }
}

export function createApiClient({
  baseUrl = resolveApiBaseUrl(),
  fetchImpl = globalThis.fetch,
} = {}) {
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, '')
  let refreshPromise = null
  const authenticatedImageCache = new Map()

  async function authenticatedFetch(url, options, authenticated) {
    let response = await fetchImpl(url, options)
    if (authenticated && response.status === 401) {
      const session = await refresh()
      if (!session?.accessToken) throw new ApiError(401)
      response = await fetchImpl(url, {
        ...options,
        headers: { ...options.headers, [AUTHORIZATION_HEADER]: `Bearer ${session.accessToken}` },
      })
    }
    return response
  }

  async function get(path, { signal, authenticated = false } = {}) {
    const response = await authenticatedFetch(`${normalizedBaseUrl}/${path.replace(/^\/+/, '')}`, {
      method: 'GET',
      headers: { Accept: 'application/json', ...(authenticated && accessTokenInMemory ? { [AUTHORIZATION_HEADER]: `Bearer ${accessTokenInMemory}` } : {}) },
      signal,
    }, authenticated)

    if (!response.ok) {
      let payload = null
      try { payload = await response.json() } catch { /* Non-JSON error response. */ }
      throw Object.assign(new ApiError(response.status), { payload })
    }
    if (response.status === 204) return null

    try {
      return await response.json()
    } catch {
      throw new ApiError(response.status)
    }
  }

  async function send(method, path, body, { authenticated = false, refresh: isRefresh = false } = {}) {
    const headers = { Accept: 'application/json', 'Content-Type': 'application/json' }
    if (authenticated && accessTokenInMemory) headers[AUTHORIZATION_HEADER] = `Bearer ${accessTokenInMemory}`
    const response = await authenticatedFetch(`${normalizedBaseUrl}/${path.replace(/^\/+/, '')}`, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(isRefresh ? { credentials: 'include' } : {}),
    }, authenticated && !isRefresh)
    let result = null
    try { result = await response.json() } catch { /* Empty success response. */ }
    if (!response.ok) throw Object.assign(new ApiError(response.status), {
      payload: result,
      retryAfter: response.headers?.get?.('Retry-After') || null,
    })
    return result
  }

  async function sendText(method, path, body, { authenticated = false } = {}) {
    const headers = { Accept: 'text/csv, text/plain;q=0.9, application/json;q=0.8', 'Content-Type': 'application/json' }
    if (authenticated && accessTokenInMemory) headers[AUTHORIZATION_HEADER] = `Bearer ${accessTokenInMemory}`
    const response = await authenticatedFetch(`${normalizedBaseUrl}/${path.replace(/^\/+/, '')}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, authenticated)
    const text = await response.text()
    if (!response.ok) {
      let payload = null
      try { payload = text ? JSON.parse(text) : null } catch { /* Non-JSON error response. */ }
      throw Object.assign(new ApiError(response.status), { payload })
    }
    return text
  }

  async function getText(path, { authenticated = false, headers: extraHeaders = {} } = {}) {
    const headers = {
      Accept: 'text/csv, text/plain;q=0.9, application/json;q=0.8',
      ...extraHeaders,
    }
    if (authenticated && accessTokenInMemory) headers[AUTHORIZATION_HEADER] = `Bearer ${accessTokenInMemory}`
    const response = await authenticatedFetch(`${normalizedBaseUrl}/${path.replace(/^\/+/, '')}`, {
      method: 'GET',
      headers,
    }, authenticated)
    const text = await response.text()
    if (!response.ok) {
      let payload = null
      try { payload = text ? JSON.parse(text) : null } catch { /* Non-JSON error response. */ }
      throw Object.assign(new ApiError(response.status), { payload })
    }
    return text
  }

  const post = (path, body, options) => send('POST', path, body, options)
  const postText = (path, body, options) => sendText('POST', path, body, options)

  async function refresh() {
    if (!refreshPromise) {
      refreshPromise = send('POST', 'users/auth/refresh', {}, { refresh: true })
        .then((session) => {
          if (!session?.accessToken) throw new ApiError(401)
          accessTokenInMemory = session.accessToken
          return session
        })
        .catch((error) => {
          if (error.status === 401) {
            accessTokenInMemory = null
            authenticatedImageCache.clear()
            discoveryCache.clear()
          }
          throw error
        })
        .finally(() => { refreshPromise = null })
    }
    return refreshPromise
  }

  async function upload(path, file) {
    const response = await authenticatedFetch(`${normalizedBaseUrl}/${path.replace(/^\/+/, '')}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json', 'Content-Type': 'application/octet-stream',
        ...(accessTokenInMemory ? { [AUTHORIZATION_HEADER]: `Bearer ${accessTokenInMemory}` } : {}),
      },
      body: file,
    }, true)
    let result = null
    try { result = await response.json() } catch { /* Non-JSON response. */ }
    if (!response.ok) throw Object.assign(new ApiError(response.status), { payload: result })
    return result
  }

  async function getAuthenticatedImage(path, photoId) {
    if (photoId && authenticatedImageCache.has(photoId)) return authenticatedImageCache.get(photoId)
    const imageUrl = path.startsWith('/api/')
      ? (normalizedBaseUrl.startsWith('/') ? path : `${new URL(normalizedBaseUrl).origin}${path}`)
      : `${normalizedBaseUrl}/${path.replace(/^\/+/, '')}`
    const response = await authenticatedFetch(imageUrl, {
      method: 'GET', headers: { ...(accessTokenInMemory ? { [AUTHORIZATION_HEADER]: `Bearer ${accessTokenInMemory}` } : {}) },
    }, true)
    if (!response.ok) throw new ApiError(response.status)
    const dataUrl = await blobToDataUrl(await response.blob())
    if (photoId) authenticatedImageCache.set(photoId, dataUrl)
    return dataUrl
  }

  async function getAuthenticatedBlob(path) {
    const imageUrl = path.startsWith('/api/')
      ? (normalizedBaseUrl.startsWith('/') ? path : `${new URL(normalizedBaseUrl).origin}${path}`)
      : `${normalizedBaseUrl}/${path.replace(/^\/+/, '')}`
    const response = await authenticatedFetch(imageUrl, {
      method: 'GET',
      headers: { ...(accessTokenInMemory ? { [AUTHORIZATION_HEADER]: `Bearer ${accessTokenInMemory}` } : {}) },
    }, true)
    if (!response.ok) {
      let payload = null
      try { payload = await response.json() } catch { /* Non-JSON error response. */ }
      throw Object.assign(new ApiError(response.status), { payload })
    }
    return response.blob()
  }

  function queryString(values) {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(values || {})) {
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item !== undefined && item !== null && item !== '') params.append(key, String(item))
        }
      } else if (value !== undefined && value !== null && value !== '') {
        params.set(key, String(value))
      }
    }
    const encoded = params.toString()
    return encoded ? `?${encoded.replace(/\+/g, '%20')}` : ''
  }

  return {
    setAccessToken(token) {
      const nextToken = token || null
      if (nextToken !== accessTokenInMemory) authenticatedImageCache.clear()
      accessTokenInMemory = nextToken
    },
    clearAccessToken() {
      accessTokenInMemory = null
      authenticatedImageCache.clear()
      discoveryCache.clear()
    },
    isAuthenticated() { return Boolean(accessTokenInMemory) },
    getMainCategories: () => discoveryCache.get('categories:main', () => get('catalog/main-categories')),
    getSubCategories: (id) => discoveryCache.get(`categories:sub:${encodeURIComponent(id)}`, () => get(`catalog/main-categories/${encodeURIComponent(id)}/sub-categories`)),
    getManagedAttributes: (type) => get(`catalog/attributes/${encodeURIComponent(type)}`),
    getManagedAttributeApprovalQueue: () => get('catalog/attribute-approval-queue', { authenticated: true }),
    approveManagedAttribute: (id) => post(`catalog/attributes/${encodeURIComponent(id)}/approve`, {}, { authenticated: true }),
    rejectManagedAttribute: (id, reason) => post(`catalog/attributes/${encodeURIComponent(id)}/reject`, { reason }, { authenticated: true }),
    getCities: () => get('users/cities'),
    getMe: () => get('users/me', { authenticated: true }),
    setCity: (cityId) => send('PATCH', 'users/me/city', { cityId }, { authenticated: true }),
    setMarketingOptIn: (marketingOptIn) => send('PATCH', 'users/me/marketing-opt-in', { marketingOptIn }, { authenticated: true }),
    getSizeOptions: (subCategoryId) => get(`catalog/size-options${queryString({ subCategoryId })}`),
    getDeliveryCities: () => get('delivery-cities'),
    getSearchVocabulary: () => get('discovery/vocabulary'),
    getFilteredListings: (filters = {}) => {
      const query = queryString(filters)
      return discoveryCache.get(`browse:${query}`, () => get(`discovery/filter${query}`))
    },
    getShareUrl: (id) => get(`discovery/listings/${encodeURIComponent(id)}/share-url`),
    addFavorite: (id) => post(`discovery/listings/${encodeURIComponent(id)}/favorite`, {}, { authenticated: true }),
    removeFavorite: (id) => send('DELETE', `discovery/listings/${encodeURIComponent(id)}/favorite`, undefined, { authenticated: true }),
    getFavorites: (options = {}) => get(`discovery/favorites${queryString(options)}`, { authenticated: true }),
    startConversation: (listingId) => post('negotiation/conversations', { listingId }, { authenticated: true }),
    getConversationInbox: (options = {}) => get(`negotiation/conversations${queryString(options)}`, { authenticated: true }),
    getConversationMessages: (id) => get(`negotiation/conversations/${encodeURIComponent(id)}/messages`, { authenticated: true }),
    markConversationRead: (id) => send('PATCH', `negotiation/conversations/${encodeURIComponent(id)}/read`, {}, { authenticated: true }),
    sendConversationMessage: (id, body) => post(`negotiation/conversations/${encodeURIComponent(id)}/messages`, { body }, { authenticated: true }),
    getTeamMessageInbox: () => get('team-messages/inbox', { authenticated: true }),
    getTeamMessageThread: (id) => get(`team-messages/threads/${encodeURIComponent(id)}`, { authenticated: true }),
    replyToTeamMessage: (id, body) => post(`team-messages/threads/${encodeURIComponent(id)}/replies`, { body }, { authenticated: true }),
    markTeamAnnouncementRead: (id) => send('PATCH', `team-messages/announcements/${encodeURIComponent(id)}/read`, {}, { authenticated: true }),
    openAnnouncementSupportThread: (id) => post(`team-messages/announcements/${encodeURIComponent(id)}/support-thread`, {}, { authenticated: true }),
    getNotifications: ({ unreadOnly = false } = {}) => get(`notifications${queryString({ unreadOnly: unreadOnly ? 'true' : '' })}`, { authenticated: true }),
    markNotificationRead: (id) => send('PATCH', `notifications/${encodeURIComponent(id)}/read`, {}, { authenticated: true }),
    getConditionTypes: () => get('catalog/condition-types'),
    getMeasurementFields: (id) => get(`catalog/sub-categories/${encodeURIComponent(id)}/measurement-fields`),
    getSeoRecommendation: (input) => post('listings/seo-recommendation', input, { authenticated: true }),
    createListing: (input) => post('listings', input, { authenticated: true }),
    getMyListings: () => get('listings/mine', { authenticated: true }),
    updateListing: (id, patch) => send('PATCH', `listings/${encodeURIComponent(id)}`, patch, { authenticated: true }),
    deleteListing: (id) => send('DELETE', `listings/${encodeURIComponent(id)}`, undefined, { authenticated: true }),
    uploadListingImage: (id, slot, file) => upload(`media/listings/${encodeURIComponent(id)}/images?slot=${encodeURIComponent(slot)}`, file),
    submitListing: (id) => post(`listings/${encodeURIComponent(id)}/submit`, {}, { authenticated: true }),
    submitListingRevision: (id, input) => post(`listings/${encodeURIComponent(id)}/revisions`, input, { authenticated: true }),
    getListingRevisions: (id) => get(`listings/${encodeURIComponent(id)}/revisions`, { authenticated: true }),
    withdrawListingRevision: (id) => post(`listings/revisions/${encodeURIComponent(id)}/withdraw`, {}, { authenticated: true }),
    getListingModerationQueue: () => get('listings/moderation-queue', { authenticated: true }),
    confirmListingPhoto: (id) => post(`listings/photos/${encodeURIComponent(id)}/confirm`, {}, { authenticated: true }),
    rejectListingPhoto: (id, reason) => post(`listings/photos/${encodeURIComponent(id)}/reject`, { reason }, { authenticated: true }),
    approveListing: (id) => post(`listings/${encodeURIComponent(id)}/approve`, {}, { authenticated: true }),
    rejectListing: (id, reason) => post(`listings/${encodeURIComponent(id)}/reject`, { reason }, { authenticated: true }),
    getListingRevisionQueue: () => get('listings/revision-moderation-queue', { authenticated: true }),
    approveListingRevision: (id) => post(`listings/revisions/${encodeURIComponent(id)}/approve`, {}, { authenticated: true }),
    rejectListingRevision: (id, reason) => post(`listings/revisions/${encodeURIComponent(id)}/reject`, { reason }, { authenticated: true }),
    getPublicListing: (id) => {
      const encodedId = encodeURIComponent(id)
      return discoveryCache.get(`listing:${encodedId}`, () => get(`discovery/listings/${encodedId}`))
    },
    getListingReviews: (listingKey, options = {}) => {
      if (typeof listingKey !== 'string' || !listingKey.trim()) throw new Error('A listing is required.')
      return get(`discovery/listings/${encodeURIComponent(listingKey)}/reviews${queryString(options)}`)
    },
    getListingStatus: (id) => get(`discovery/listings/${encodeURIComponent(id)}/status`),
    buyListing: (id, input) => post(`listings/${encodeURIComponent(id)}/buy`, input, { authenticated: true }),
    fileDispute: (id, input) => post(`disputes/orders/${encodeURIComponent(id)}`, input, { authenticated: true }),
    fileReturnRequest: (orderId, input) => {
      if (typeof orderId !== 'string' || !orderId.trim()) throw new Error('An order is required.')
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          Object.keys(input).some((key) => key !== 'reason') ||
          typeof input.reason !== 'string' || input.reason.trim().length < 3 ||
          input.reason.trim().length > 500) {
        throw new Error('Return reason must be 3 to 500 characters.')
      }
      return post(`returns/orders/${encodeURIComponent(orderId)}`, { reason: input.reason.trim() }, { authenticated: true })
    },
    respondToReturnRequest: (returnId, sellerNote) => {
      if (typeof returnId !== 'string' || !returnId.trim()) throw new Error('A return request is required.')
      if (typeof sellerNote !== 'string' || sellerNote.trim().length < 3 || sellerNote.trim().length > 300) {
        throw new Error('Seller note must be 3 to 300 characters.')
      }
      return post(`returns/${encodeURIComponent(returnId)}/respond`, { sellerNote: sellerNote.trim() }, { authenticated: true })
    },
    submitCounterEvidence: (disputeId, input) => {
      if (typeof disputeId !== 'string' || !disputeId.trim()) throw new Error('A dispute is required.')
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          Object.keys(input).some((key) => !['responseText', 'evidenceUrls'].includes(key))) {
        throw new Error('Counter-evidence fields are invalid.')
      }
      const evidenceUrls = input.evidenceUrls === undefined ? [] : input.evidenceUrls
      if (!Array.isArray(evidenceUrls) || evidenceUrls.length > 2 ||
          evidenceUrls.some((value) => {
            if (typeof value !== 'string') return true
            try {
              const url = new URL(value.trim())
              return url.protocol !== 'https:' || !url.hostname || url.username || url.password
            } catch {
              return true
            }
          })) {
        throw new Error('Add no more than 2 valid HTTPS evidence URLs.')
      }
      return post(`disputes/${encodeURIComponent(disputeId)}/counter-evidence`, {
        responseText: typeof input.responseText === 'string' ? input.responseText : null,
        evidenceUrls: evidenceUrls.map((value) => value.trim()),
      }, { authenticated: true })
    },
    addDisputeEvidence: (disputeId, input) => {
      if (typeof disputeId !== 'string' || !disputeId.trim()) throw new Error('A dispute is required.')
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Evidence is required.')
      const keys = Object.keys(input)
      if (keys.length !== 1) throw new Error('Provide exactly one evidence note or HTTPS link.')
      let body
      if (Object.hasOwn(input, 'note')) {
        if (typeof input.note !== 'string' || input.note.trim().length < 3 || input.note.trim().length > 500) {
          throw new Error('Evidence note must be 3 to 500 characters.')
        }
        body = { note: input.note.trim() }
      } else if (Object.hasOwn(input, 'mediaReference')) {
        if (typeof input.mediaReference !== 'string') throw new Error('Evidence link must use HTTPS.')
        try {
          const url = new URL(input.mediaReference.trim())
          if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
            throw new Error('Evidence link must use HTTPS.')
          }
          body = { mediaReference: url.href }
        } catch {
          throw new Error('Evidence link must use HTTPS.')
        }
      } else {
        throw new Error('Provide exactly one evidence note or HTTPS link.')
      }
      return post(`disputes/${encodeURIComponent(disputeId)}/evidence`, body, { authenticated: true })
    },
    getPartyDisputeEvidence: (disputeId) => {
      if (typeof disputeId !== 'string' || !disputeId.trim()) throw new Error('A dispute is required.')
      return get(`disputes/${encodeURIComponent(disputeId)}/party-evidence`, { authenticated: true })
    },
    withdrawDispute: (disputeId) => {
      if (typeof disputeId !== 'string' || !disputeId.trim()) throw new Error('A dispute is required.')
      return post(`disputes/${encodeURIComponent(disputeId)}/withdraw`, {}, { authenticated: true })
    },
    submitOrderReview: (orderId, input) => {
      if (typeof orderId !== 'string' || !orderId.trim()) throw new Error('An order is required.')
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          Object.keys(input).some((key) => !['rating', 'itemRating', 'body'].includes(key)) ||
          !Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
        throw new Error('Review rating must be an integer from 1 to 5.')
      }
      if (Object.hasOwn(input, 'itemRating') && input.itemRating !== null && input.itemRating !== undefined &&
          (!Number.isInteger(input.itemRating) || input.itemRating < 1 || input.itemRating > 5)) {
        throw new Error('Item rating must be an integer from 1 to 5.')
      }
      if (Object.hasOwn(input, 'body') && input.body !== null && input.body !== undefined &&
          (typeof input.body !== 'string' || input.body.trim().length < 3 || input.body.trim().length > 1000)) {
        throw new Error('Review body must be 3 to 1000 characters.')
      }
      return post(`orders/${encodeURIComponent(orderId)}/reviews`, {
        rating: input.rating,
        ...(Object.hasOwn(input, 'itemRating') ? { itemRating: input.itemRating === null ? null : input.itemRating } : {}),
        ...(Object.hasOwn(input, 'body') ? { body: input.body === null ? null : input.body.trim() } : {}),
      }, { authenticated: true })
    },
    reportReview: (reviewId, reason) => {
      if (typeof reviewId !== 'string' || !reviewId.trim()) throw new Error('A review is required.')
      if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 300) {
        throw new Error('Report reason must be 3 to 300 characters.')
      }
      return post(`reviews/${encodeURIComponent(reviewId)}/reports`, { reason: reason.trim() }, { authenticated: true })
    },
    getReviewModerationQueue: (options = {}) => get(`reviews/moderation-queue${queryString(options)}`, { authenticated: true }),
    hideReview: (reviewId, reason) => {
      if (typeof reviewId !== 'string' || !reviewId.trim()) throw new Error('A review is required.')
      if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 300) {
        throw new Error('Hide reason must be 3 to 300 characters.')
      }
      return post(`reviews/${encodeURIComponent(reviewId)}/hide`, { reason: reason.trim() }, { authenticated: true })
    },
    restoreReview: (reviewId, reason) => {
      if (typeof reviewId !== 'string' || !reviewId.trim()) throw new Error('A review is required.')
      if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 300) {
        throw new Error('Restore reason must be 3 to 300 characters.')
      }
      return post(`reviews/${encodeURIComponent(reviewId)}/restore`, { reason: reason.trim() }, { authenticated: true })
    },
    getSellerReviews: (sellerId, options = {}) => {
      if (typeof sellerId !== 'string' || !sellerId.trim()) throw new Error('A seller is required.')
      return get(`reviews/sellers/${encodeURIComponent(sellerId)}${queryString(options)}`)
    },
    getOrderSummary: (id) => get(`orders/${encodeURIComponent(id)}/summary`, { authenticated: true }),
    getMyOrders: (options = {}) => get(`orders/mine${queryString(options)}`, { authenticated: true }),
    getSellingOrders: (options = {}) => get(`orders/selling${queryString(options)}`, { authenticated: true }),
    getSellingOrder: (id) => get(`orders/selling/${encodeURIComponent(id)}`, { authenticated: true }),
    createOrderPayment: (id) => post(`orders/${encodeURIComponent(id)}/payment`, {}, { authenticated: true }),
    cancelReservationOrder: (id) => post(`orders/${encodeURIComponent(id)}/cancel`, {}, { authenticated: true }),
    searchListings: (input = {}) => {
      const values = typeof input === 'string' ? { q: input } : input
      const query = queryString(values)
      return discoveryCache.get(`search:${query}`, () => get(`discovery/search${query}`))
    },
    getAuthenticatedImage,
    getAuthenticatedBlob,
    login: (input) => post('users/login', input),
    staffLogin: (input) => post('users/login/totp', input),
    verifyEmailCode: (input) => post('users/login/verify-email-code', input),
    confirmEmailVerification: (input) => post('users/email/verification/confirm', input),
    requestEmailVerification: (input) => post('users/email/verification/request', input),
    register: (input) => post('users/register', input),
    requestPasswordReset: (email, challengeToken) => post('users/password/forgot', { email, challengeToken }),
    resetPassword: (input) => post('users/password/reset', input),
    refresh,
    logout: () => post('users/logout', {}, { authenticated: true }),
    getSellerApplication: () => get('users/me/seller-application', { authenticated: true }),
    submitSellerApplication: (input) => post('users/seller-applications', input, { authenticated: true }),
    getSellerProfile: () => get('users/me/seller-profile', { authenticated: true }),
    beginAuthenticatorEnrollment: () => post('users/me/authenticator/enroll', {}, { authenticated: true }),
    confirmAuthenticatorEnrollment: (code) => post('users/me/authenticator/confirm', { code }, { authenticated: true }),
    createStepUpGrant: (action, code) => post('users/auth/step-up', { action, code }, { authenticated: true }),
    getPayout: () => get('users/me/payout', { authenticated: true }),
    getMyPayouts: (filters = {}) => get(`users/me/payouts${queryString(filters)}`, { authenticated: true }),
    getSellerPayoutProof: (payoutId) => getAuthenticatedBlob(
      `users/me/payouts/${encodeURIComponent(payoutId)}/proof`,
    ),
    updatePayout: (input) => send('PATCH', 'users/me/payout-method', input, { authenticated: true }),
    updatePassword: (input) => post('users/auth/password/change', input, { authenticated: true }),
    getAdminApplications: (status = 'pending') => get(`admin/seller-applications${queryString({ status })}`, { authenticated: true }),
    revealAdminUserContact: (userId, context) => post(
      'admin/users/contact-reveal',
      { userId, context },
      { authenticated: true },
    ),
    getAdminMessages: (includeArchived = false) => get(
      `admin/messages${queryString({ includeArchived: includeArchived ? 'true' : '' })}`,
      { authenticated: true },
    ),
    searchAdminMessageRecipients: (query) => post(
      'admin/messages/recipients/search', { query }, { authenticated: true },
    ),
    getAdminAnnouncementRecipientCount: (audience, category) => get(
      `admin/messages/announcement-count${queryString({ audience, category })}`,
      { authenticated: true },
    ),
    sendAdminDirectMessage: (input) => post('admin/messages/direct', input, { authenticated: true }),
    sendAdminAnnouncement: (input) => post('admin/messages/announcements', input, { authenticated: true }),
    getAdminMessageThread: (id) => get(`admin/messages/threads/${encodeURIComponent(id)}`, { authenticated: true }),
    replyToAdminMessageThread: (id, body) => post(
      `admin/messages/threads/${encodeURIComponent(id)}/replies`, { body }, { authenticated: true },
    ),
    archiveAdminMessageThread: (id) => send(
      'PATCH', `admin/messages/threads/${encodeURIComponent(id)}/archive`, {}, { authenticated: true },
    ),
    getAdminAnnouncement: (id) => get(`admin/messages/announcements/${encodeURIComponent(id)}`, { authenticated: true }),
    getAdminDeliveryCities: () => get('admin/delivery-cities', { authenticated: true }),
    setAdminDeliveryCityActive: (cityId, active) => send(
      'PUT',
      `admin/delivery-cities/${encodeURIComponent(cityId)}`,
      { active },
      { authenticated: true },
    ),
    reviewSellerApplication: (id, decision, reason) => post(`admin/seller-applications/${encodeURIComponent(id)}/review`, { decision, reason }, { authenticated: true }),
    verifySellerIdentity: (id, input) => post(`admin/sellers/${encodeURIComponent(id)}/verify-identity`, input, { authenticated: true }),
    getAdminPayouts: () => get('admin/payouts', { authenticated: true }),
    setPayoutHold: (id, reason) => post(`admin/payouts/${encodeURIComponent(id)}/hold`, { reason }, { authenticated: true }),
    clearPayoutHold: (id, reason) => post(`admin/payouts/${encodeURIComponent(id)}/hold/clear`, { reason }, { authenticated: true }),
    getAdminPayoutSettings: () => get('admin/payout-settings', { authenticated: true }),
    updateAdminCommission: (percent, stepUpGrant) => {
      if (typeof stepUpGrant !== 'string' || !stepUpGrant.trim()) {
        throw new Error('A step-up grant is required to update commission.')
      }
      return send('PATCH', 'admin/fees/commission', { percent, stepUpGrant }, { authenticated: true })
    },
    getAdminSellerPayouts: (filters = {}) => get(`admin/seller-payouts${queryString(filters)}`, { authenticated: true }),
    getAdminSalesReport: (filters = {}) => get(`admin/reports/sales${queryString(filters)}`, { authenticated: true }),
    exportAdminSalesReport: (filters, stepUpGrant) => {
      if (typeof stepUpGrant !== 'string' || !stepUpGrant.trim()) {
        throw new Error('A step-up grant is required to export the sales report.')
      }
      return getText(`admin/reports/sales/export${queryString(filters)}`, {
        authenticated: true,
        headers: { 'X-Step-Up-Grant': stepUpGrant },
      })
    },
    getAdminSellerPayout: (id) => get(`admin/seller-payouts/${encodeURIComponent(id)}`, { authenticated: true }),
    revealAdminSellerPayoutDetails: (input) => post('admin/seller-payouts/reveal-details', input, { authenticated: true }),
    uploadAdminSellerPayoutProof: (id, file) => upload(
      `admin/seller-payouts/${encodeURIComponent(id)}/proof`,
      file,
    ),
    approveAdminSellerPayout: (id, input) => post(`admin/seller-payouts/${encodeURIComponent(id)}/approve`, input, { authenticated: true }),
    markAdminSellerPayoutPaid: (id, input) => post(`admin/seller-payouts/${encodeURIComponent(id)}/paid`, input, { authenticated: true }),
    markAdminSellerPayoutFailed: (id, input) => post(`admin/seller-payouts/${encodeURIComponent(id)}/failed`, input, { authenticated: true }),
    retryAdminSellerPayout: (id, input) => post(`admin/seller-payouts/${encodeURIComponent(id)}/retry`, input, { authenticated: true }),
    exportAdminSellerPayouts: (input) => postText('admin/seller-payouts/export', input, { authenticated: true }),
    getAdminHeldFunds: (filters = {}) => get(`admin/held-funds${queryString(filters)}`, { authenticated: true }),
    decideAdminHeldFunds: (id, input) => post(`admin/held-funds/${encodeURIComponent(id)}/decision`, input, { authenticated: true }),
    getAdminOrders: (filters = {}) => get(`admin/orders${queryString(filters)}`, { authenticated: true }),
    getAdminOrder: (id) => get(`admin/orders/${encodeURIComponent(id)}`, { authenticated: true }),
    getAdminManualRefunds: (filters = {}) => get(`admin/refunds${queryString(filters)}`, { authenticated: true }),
    getAdminManualRefund: (id) => get(`admin/refunds/${encodeURIComponent(id)}`, { authenticated: true }),
    getAdminReturns: (filters = {}) => get(`admin/returns${queryString(filters)}`, { authenticated: true }),
    getAdminReturn: (id) => get(`admin/returns/${encodeURIComponent(id)}`, { authenticated: true }),
    decideAdminReturn: (id, input) => {
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          Object.keys(input).some((key) => !['decision', 'decisionNote', 'sellerAtFault', 'stepUpGrant'].includes(key)) ||
          !['approve_refund', 'reject'].includes(input.decision) ||
          typeof input.decisionNote !== 'string' ||
          input.decisionNote.trim().length < 3 || input.decisionNote.trim().length > 300 ||
          typeof input.stepUpGrant !== 'string' || !input.stepUpGrant.trim()) {
        throw new Error('A valid return decision and step-up grant are required.')
      }
      if (input.sellerAtFault !== undefined && typeof input.sellerAtFault !== 'boolean') {
        throw new Error('Seller at fault must be a boolean.')
      }
      return post(`admin/returns/${encodeURIComponent(id)}/decide`, {
        decision: input.decision,
        decisionNote: input.decisionNote.trim(),
        ...(input.decision === 'approve_refund' && typeof input.sellerAtFault === 'boolean'
          ? { sellerAtFault: input.sellerAtFault } : {}),
        stepUpGrant: input.stepUpGrant,
      }, { authenticated: true })
    },
    getAdminChargebacks: (filters = {}) => get(`admin/chargebacks${queryString(filters)}`, { authenticated: true }),
    getAdminChargeback: (id) => get(`admin/chargebacks/${encodeURIComponent(id)}`, { authenticated: true }),
    recordAdminChargeback: (orderId, input) => {
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          Object.keys(input).some((key) => !['amount', 'reference', 'note', 'stepUpGrant'].includes(key)) ||
          !isValidPositiveChargebackAmount(input.amount) || typeof input.reference !== 'string' ||
          input.reference.trim().length < 3 || input.reference.trim().length > 100 ||
          typeof input.note !== 'string' || input.note.trim().length < 3 || input.note.trim().length > 300 ||
          typeof input.stepUpGrant !== 'string' || !input.stepUpGrant.trim()) {
        throw new Error('A valid chargeback form and step-up grant are required.')
      }
      return post(`admin/orders/${encodeURIComponent(orderId)}/chargebacks`, {
        amount: input.amount.trim(),
        reference: input.reference.trim(),
        note: input.note.trim(),
        stepUpGrant: input.stepUpGrant,
      }, { authenticated: true })
    },
    resolveAdminChargeback: (id, input) => {
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          !['won', 'lost'].includes(input.outcome) ||
          typeof input.resolutionNote !== 'string' ||
          input.resolutionNote.trim().length < 3 || input.resolutionNote.trim().length > 300 ||
          typeof input.stepUpGrant !== 'string' || !input.stepUpGrant.trim()) {
        throw new Error('A valid chargeback resolution and step-up grant are required.')
      }
      return post(`admin/chargebacks/${encodeURIComponent(id)}/resolve`, {
        outcome: input.outcome,
        resolutionNote: input.resolutionNote.trim(),
        stepUpGrant: input.stepUpGrant,
      }, { authenticated: true })
    },
    recordAdminRefusedDelivery: (orderId, input) => {
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          Object.keys(input).some((key) => key !== 'note') ||
          typeof input.note !== 'string' ||
          input.note.trim().length < 3 || input.note.trim().length > 300) {
        throw new Error('Refused-delivery note must be 3 to 300 characters.')
      }
      return post(`admin/orders/${encodeURIComponent(orderId)}/refused-delivery`, { note: input.note.trim() }, { authenticated: true })
    },
    markAdminDeliveryLost: (orderId, input) => {
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          Object.keys(input).some((key) => !['reason', 'stepUpGrant'].includes(key)) ||
          typeof input.reason !== 'string' ||
          input.reason.trim().length < 3 || input.reason.trim().length > 300 ||
          typeof input.stepUpGrant !== 'string' || !input.stepUpGrant.trim()) {
        throw new Error('A lost-delivery reason and step-up grant are required.')
      }
      return post(`admin/orders/${encodeURIComponent(orderId)}/lost-delivery`, {
        reason: input.reason.trim(),
        stepUpGrant: input.stepUpGrant,
      }, { authenticated: true })
    },
    getAdminConsistencyFindings: (filters = {}) => get(`admin/consistency-findings${queryString(filters)}`, { authenticated: true }),
    getAdminRefundsNeedingAttention: (filters = {}) => get(`admin/refunds/attention${queryString(filters)}`, { authenticated: true }),
    retryAdminFailedRefund: (id) => post(`admin/refunds/${encodeURIComponent(id)}/retry`, {}, { authenticated: true }),
    getAdminRefundableBalance: (orderId) => get(`admin/orders/${encodeURIComponent(orderId)}/refundable-balance`, { authenticated: true }),
    requestAdminManualRefund: (orderId, input) => post(`admin/orders/${encodeURIComponent(orderId)}/refunds`, input, { authenticated: true }),
    decideAdminManualRefund: (id, decision, input) => post(`admin/refunds/${encodeURIComponent(id)}/${decision}`, input, { authenticated: true }),
    recordAdminHandover: (id, input) => send('PATCH', `admin/orders/${encodeURIComponent(id)}/delivery`, input, { authenticated: true }),
    markAdminOrderDelivered: (id, input) => post(`admin/orders/${encodeURIComponent(id)}/delivered`, input, { authenticated: true }),
    releaseAdminOrderPayout: (id, input) => post(`admin/orders/${encodeURIComponent(id)}/payout/release`, input, { authenticated: true }),
    getAdminExceptions: (filters = {}) => get(`admin/order-exceptions${queryString(filters)}`, { authenticated: true }),
    resolveAdminException: (id, resolutionNote) => post(`admin/order-exceptions/${encodeURIComponent(id)}/resolve`, { resolutionNote }, { authenticated: true }),
    getAdminDisputes: (filters = {}) => get(`disputes${queryString(filters)}`, { authenticated: true }),
    getAdminDisputeEvidence: (id) => get(`disputes/${encodeURIComponent(id)}/evidence`, { authenticated: true }),
    resolveAdminDispute: (id, input) => post(`disputes/${encodeURIComponent(id)}/resolve`, input, { authenticated: true }),
  }
}

export const api = createApiClient()
