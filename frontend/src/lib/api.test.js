import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, createApiClient, resolveApiBaseUrl } from './api.js'

test('FR-84: development API default follows the page host and production accepts /api or HTTPS', () => {
  assert.equal(resolveApiBaseUrl({
    development: true,
    location: { hostname: '127.0.0.1', protocol: 'http:' },
  }), 'http://127.0.0.1:3000/api')
  assert.equal(resolveApiBaseUrl({ configuredBaseUrl: '/api', production: true }), '/api')
  assert.equal(resolveApiBaseUrl({ configuredBaseUrl: 'https://api.example.test/api', production: true }),
    'https://api.example.test/api')
  assert.throws(() => resolveApiBaseUrl({ configuredBaseUrl: '', production: true }), /VITE_API_BASE_URL/)
  assert.throws(() => resolveApiBaseUrl({ production: true }), /VITE_API_BASE_URL/)
  assert.throws(() => resolveApiBaseUrl({ configuredBaseUrl: 'http://api.example.test/api', production: true }),
    /absolute HTTPS URL/)
})

test('FR-19: authenticated moderation images return data URLs and cache by photo id', async () => {
  let requestUrl
  let requests = 0
  const client = createApiClient({
    baseUrl: '/api',
    fetchImpl: async (url) => {
      requestUrl = url
      requests += 1
      return { ok: true, blob: async () => new Blob(['image'], { type: 'image/png' }) }
    },
  })

  const dataUrl = await client.getAuthenticatedImage('/api/media/images/1/original', 'photo-1')
  const cachedDataUrl = await client.getAuthenticatedImage('/api/media/images/1/original', 'photo-1')

  assert.equal(requestUrl, '/api/media/images/1/original')
  assert.match(dataUrl, /^data:image\/png;base64,/)
  assert.equal(cachedDataUrl, dataUrl)
  assert.equal(requests, 1)
})

test('public catalog client requests the existing main-categories endpoint', async () => {
  let requestUrl
  let requestOptions
  const client = createApiClient({
    baseUrl: 'http://localhost:3000/api/',
    fetchImpl: async (url, options) => {
      requestUrl = url
      requestOptions = options
      return { ok: true, status: 200, json: async () => [{ id: 'category-1', name: 'Clothing' }] }
    },
  })

  const categories = await client.getMainCategories()

  assert.equal(requestUrl, 'http://localhost:3000/api/catalog/main-categories')
  assert.equal(requestOptions.method, 'GET')
  assert.deepEqual(categories, [{ id: 'category-1', name: 'Clothing' }])
})

test('public search client encodes the query in the existing discovery endpoint', async () => {
  let requestUrl
  const client = createApiClient({
    baseUrl: 'http://localhost:3000/api',
    fetchImpl: async (url) => {
      requestUrl = url
      return { ok: true, status: 200, json: async () => ({ items: [], nextCursor: null, hasNextPage: false }) }
    },
  })

  const result = await client.searchListings('silk outfit')

  assert.equal(requestUrl, 'http://localhost:3000/api/discovery/search?q=silk%20outfit')
  assert.deepEqual(result, { items: [], nextCursor: null, hasNextPage: false })
})

test('FR-48: sales report export sends a fresh step-up grant in an authenticated header', async () => {
  let call
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      call = { url, options }
      return { ok: true, status: 200, text: async () => 'recordType,sellerName' }
    },
  })
  client.setAccessToken('memory-only-admin-token')
  const csv = await client.exportAdminSalesReport(
    { from: '2026-12-01', to: '2026-12-25' },
    'fresh-step-up-grant',
  )

  assert.equal(csv, 'recordType,sellerName')
  assert.equal(call.url, 'https://api.example.test/api/admin/reports/sales/export?from=2026-12-01&to=2026-12-25')
  assert.equal(call.options.method, 'GET')
  assert.equal(call.options.headers.Authorization, 'Bearer memory-only-admin-token')
  assert.equal(call.options.headers['X-Step-Up-Grant'], 'fresh-step-up-grant')
  assert.equal(call.url.includes('fresh-step-up-grant'), false)
})

test('CT1: Admin contact reveal posts only the user and record context', async () => {
  let call
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      call = { url, options }
      return { ok: true, status: 200, json: async () => ({ userId: 'buyer-1' }) }
    },
  })
  client.setAccessToken('memory-only-admin-token')
  await client.revealAdminUserContact('buyer-1', { orderId: 'order-1' })

  assert.equal(call.url, 'https://api.example.test/api/admin/users/contact-reveal')
  assert.equal(call.options.method, 'POST')
  assert.deepEqual(JSON.parse(call.options.body), {
    userId: 'buyer-1',
    context: { orderId: 'order-1' },
  })
  assert.equal(call.options.headers.Authorization, 'Bearer memory-only-admin-token')
})

test('public discovery responses are cached while personal API responses are not', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async () => ({ items: [] }) }
    },
  })
  client.clearAccessToken()
  client.setAccessToken('memory-only-token')

  await client.getFilteredListings({ q: 'silk' })
  await client.getFilteredListings({ q: 'silk' })
  await client.getFavorites()
  await client.getFavorites()

  assert.equal(calls.filter(({ url }) => url.includes('/discovery/filter')).length, 1)
  assert.equal(calls.filter(({ url }) => url.includes('/discovery/favorites')).length, 2)
  assert.ok(calls.filter(({ url }) => url.includes('/discovery/favorites'))
    .every(({ options }) => options.headers.Authorization === 'Bearer memory-only-token'))
})

test('clearing the access token clears cached public discovery data', async () => {
  let requests = 0
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async () => {
      requests += 1
      return { ok: true, status: 200, json: async () => [] }
    },
  })
  client.clearAccessToken()
  await client.getMainCategories()
  client.clearAccessToken()
  await client.getMainCategories()
  assert.equal(requests, 2)
})

test('a rejected refresh clears cached public discovery data', async () => {
  let categoryRequests = 0
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url) => {
      if (url.endsWith('/users/auth/refresh')) {
        return { ok: false, status: 401, json: async () => ({ error: 'expired' }) }
      }
      categoryRequests += 1
      return { ok: true, status: 200, json: async () => [] }
    },
  })
  client.clearAccessToken()
  await client.getMainCategories()
  await assert.rejects(client.refresh(), (error) => error.status === 401)
  await client.getMainCategories()
  assert.equal(categoryRequests, 2)
})

test('FR-03: city and current-user helpers use the authenticated API contract', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async () => ({ cityId: 'city-2', cityName: 'Lahore' }) }
    },
  })
  client.setAccessToken('short-lived-memory-token')
  await client.getMe()
  await client.setCity('city-2')

  assert.equal(calls[0].url, 'https://api.example.test/api/users/me')
  assert.equal(calls[0].options.headers.Authorization, 'Bearer short-lived-memory-token')
  assert.equal(calls[1].url, 'https://api.example.test/api/users/me/city')
  assert.equal(calls[1].options.method, 'PATCH')
  assert.deepEqual(JSON.parse(calls[1].options.body), { cityId: 'city-2' })
  assert.equal(calls[1].options.headers.Authorization, 'Bearer short-lived-memory-token')
})

test('FR-03: city changes preserve the backend 409 message', async () => {
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async () => ({
      ok: false,
      status: 409,
      json: async () => ({ error: 'City can only be changed once every 30 days.' }),
    }),
  })
  client.setAccessToken('short-lived-memory-token')

  await assert.rejects(client.setCity('city-2'), (cause) => {
    assert.equal(cause.status, 409)
    assert.equal(cause.payload.error, 'City can only be changed once every 30 days.')
    return true
  })
})

test('payout API errors preserve Retry-After for rate-limit handling', async () => {
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      headers: new Headers({ 'Retry-After': '120' }),
      json: async () => ({ error: 'Too many requests.' }),
    }),
  })
  client.setAccessToken('short-lived-memory-token')

  await assert.rejects(client.createStepUpGrant('payout.update', '123456'), (cause) => {
    assert.equal(cause.status, 429)
    assert.equal(cause.retryAfter, '120')
    return true
  })
})

test('FR-15: size options use the catalog endpoint and search sends repeated size values', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return {
        ok: true,
        status: 200,
        json: async () => url.includes('/catalog/size-options')
          ? { sizeSystem: 'alpha', options: [{ id: 'size-m', label: 'M', sizeSystem: 'alpha', displayOrder: 3 }] }
          : { items: [], nextCursor: null, hasNextPage: false },
      }
    },
  })

  test('FR-53 / FR-83f: admin application filters and password change use existing API routes', async () => {
    const calls = []
    const client = createApiClient({
      baseUrl: 'https://api.example.test/api',
      fetchImpl: async (url, options) => {
        calls.push({ url, options })
        return { ok: true, status: 200, json: async () => [] }
      },
    })
    client.setAccessToken('short-lived-memory-token')
    await client.getAdminApplications('rejected')
    await client.updatePassword({ currentPassword: 'a'.repeat(12), newPassword: 'b'.repeat(12), stepUpGrant: 'one-use-grant' })

    assert.equal(calls[0].url, 'https://api.example.test/api/admin/seller-applications?status=rejected')
    assert.equal(calls[1].url, 'https://api.example.test/api/users/auth/password/change')
    assert.deepEqual(JSON.parse(calls[1].options.body), {
      currentPassword: 'a'.repeat(12),
      newPassword: 'b'.repeat(12),
      stepUpGrant: 'one-use-grant',
    })
    assert.equal(calls[1].options.headers.Authorization, 'Bearer short-lived-memory-token')
  })

  const sizes = await client.getSizeOptions('sub-1')
  await client.searchListings({ q: 'kurta', size: ['size-m', 'M'] })

  assert.equal(calls[0].url, 'https://api.example.test/api/catalog/size-options?subCategoryId=sub-1')
  assert.deepEqual(sizes, { sizeSystem: 'alpha', options: [{ id: 'size-m', label: 'M', sizeSystem: 'alpha', displayOrder: 3 }] })
  const searchUrl = new URL(calls[1].url)
  assert.deepEqual(searchUrl.searchParams.getAll('size'), ['size-m', 'M'])
})

test('Stage 6.4 admin operations use exact encoded URLs, methods, bodies, and authentication', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    },
  })
  client.setAccessToken('staff-memory-token')
  await client.getAdminReturns({ status: 'requested', limit: 50 })
  await client.getAdminReturn('return/1')
  await client.decideAdminReturn('return/1', { decision: 'approve_refund', decisionNote: 'Approved after review', sellerAtFault: true, stepUpGrant: 'grant-a' })
  await client.getAdminChargebacks({ status: 'open', limit: 50 })
  await client.getAdminChargeback('chargeback/1')
  await client.recordAdminChargeback('order/1', { amount: '1250.50', reference: 'CB-123', note: 'Card chargeback recorded', stepUpGrant: 'grant-b' })
  await client.resolveAdminChargeback('chargeback/1', { outcome: 'won', resolutionNote: 'Issuer confirmed the seller position', stepUpGrant: 'grant-c' })
  await client.recordAdminRefusedDelivery('order/1', { note: 'Buyer refused at door' })
  await client.markAdminDeliveryLost('order/1', { reason: 'Courier confirmed parcel lost', stepUpGrant: 'grant-d' })
  await client.getAdminConsistencyFindings({ limit: 20, cursor: 'cursor-a' })

  assert.deepEqual(calls.map(({ url, options }) => [url, options.method, options.body]), [
    ['https://api.example.test/api/admin/returns?status=requested&limit=50', 'GET', undefined],
    ['https://api.example.test/api/admin/returns/return%2F1', 'GET', undefined],
    ['https://api.example.test/api/admin/returns/return%2F1/decide', 'POST', JSON.stringify({ decision: 'approve_refund', decisionNote: 'Approved after review', sellerAtFault: true, stepUpGrant: 'grant-a' })],
    ['https://api.example.test/api/admin/chargebacks?status=open&limit=50', 'GET', undefined],
    ['https://api.example.test/api/admin/chargebacks/chargeback%2F1', 'GET', undefined],
    ['https://api.example.test/api/admin/orders/order%2F1/chargebacks', 'POST', JSON.stringify({ amount: '1250.50', reference: 'CB-123', note: 'Card chargeback recorded', stepUpGrant: 'grant-b' })],
    ['https://api.example.test/api/admin/chargebacks/chargeback%2F1/resolve', 'POST', JSON.stringify({ outcome: 'won', resolutionNote: 'Issuer confirmed the seller position', stepUpGrant: 'grant-c' })],
    ['https://api.example.test/api/admin/orders/order%2F1/refused-delivery', 'POST', JSON.stringify({ note: 'Buyer refused at door' })],
    ['https://api.example.test/api/admin/orders/order%2F1/lost-delivery', 'POST', JSON.stringify({ reason: 'Courier confirmed parcel lost', stepUpGrant: 'grant-d' })],
    ['https://api.example.test/api/admin/consistency-findings?limit=20&cursor=cursor-a', 'GET', undefined],
  ])
  assert.ok(calls.every(({ options }) => options.headers.Authorization === 'Bearer staff-memory-token'))
  assert.throws(() => client.decideAdminReturn('return-1', { decision: 'reject', decisionNote: 'x', stepUpGrant: 'grant' }), /valid return decision/)
  assert.throws(() => client.recordAdminChargeback('order-1', { amount: '0', reference: 'CB-123', note: 'Valid note', stepUpGrant: 'grant' }), /valid chargeback form/)
})

test('Stage 6.4b: recordAdminChargeback rejects zero spellings and accepts positive decimals', async () => {
  const requests = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      requests.push({ url, options })
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    },
  })

  for (const amount of ['0', '0.0', '0.00']) {
    assert.throws(() => client.recordAdminChargeback('order-1', {
      amount,
      reference: 'CB-123',
      note: 'Valid note',
      stepUpGrant: 'grant',
    }), /valid chargeback form/)
  }
  for (const amount of ['0.01', '10.50']) {
    await client.recordAdminChargeback('order-1', {
      amount,
      reference: 'CB-123',
      note: 'Valid note',
      stepUpGrant: 'grant',
    })
  }

  assert.deepEqual(requests.map(({ options }) => JSON.parse(options.body).amount), ['0.01', '10.50'])
})

test('Stage 6.3 review APIs use public and staff review routes exactly', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async () => ({ reviews: [], nextCursor: null }) }
    },
  })
  await client.getListingReviews('listing/a', { limit: 20, cursor: 'review-cursor' })
  client.setAccessToken('staff-memory-token')
  await client.getReviewModerationQueue({ limit: 50, cursor: 'queue-cursor' })
  await client.hideReview('review/1', 'Hide this inappropriate review.')
  await client.restoreReview('review/2', 'Restore this review after review.')

  assert.deepEqual(calls.map(({ url, options }) => [url, options.method, options.body]), [
    ['https://api.example.test/api/discovery/listings/listing%2Fa/reviews?limit=20&cursor=review-cursor', 'GET', undefined],
    ['https://api.example.test/api/reviews/moderation-queue?limit=50&cursor=queue-cursor', 'GET', undefined],
    ['https://api.example.test/api/reviews/review%2F1/hide', 'POST', JSON.stringify({ reason: 'Hide this inappropriate review.' })],
    ['https://api.example.test/api/reviews/review%2F2/restore', 'POST', JSON.stringify({ reason: 'Restore this review after review.' })],
  ])
  assert.equal(calls[0].options.headers.Authorization, undefined)
  assert.equal(calls[1].options.headers.Authorization, 'Bearer staff-memory-token')
  assert.throws(() => client.hideReview('review-1', 'no'), /Hide reason/)
  assert.throws(() => client.restoreReview('review-1', 'no'), /Restore reason/)
})

test('API client reports non-success responses without exposing response content', async () => {
  const client = createApiClient({
    baseUrl: 'http://localhost:3000/api',
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({ error: 'database details' }) }),
  })
  client.clearAccessToken()

  await assert.rejects(client.getMainCategories(), (error) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 503)
    assert.equal(error.message, 'The API request failed with status 503.')
    assert.equal(error.message.includes('database details'), false)
    assert.deepEqual(error.payload, { error: 'database details' })
    return true
  })
})

test('FR-84, SEC-04/05: login uses a bearer challenge flow and refresh sends only the refresh cookie', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async () => ({ accessToken: 'short-lived-token' }) }
    },
  })
  await client.login({ email: 'buyer@example.test', password: ['correct', 'horse', 'battery'].join('-') })
  await client.refresh()
  assert.equal(calls[0].url, 'https://api.example.test/api/users/login')
  assert.equal(calls[0].options.headers.Authorization, undefined)
  assert.equal(calls[1].url, 'https://api.example.test/api/users/auth/refresh')
  assert.equal(calls[1].options.credentials, 'include')
  assert.equal(calls[1].options.headers.Authorization, undefined)
  assert.equal(Object.hasOwn(globalThis, 'localStorage'), false)
})

test('FR-83d: email verification methods use the exact request routes and payloads', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 202, json: async () => ({ message: 'accepted' }) }
    },
  })

  await client.confirmEmailVerification({ email: 'buyer@example.test', code: '246810' })
  await client.requestEmailVerification({ email: 'buyer@example.test' })
  await client.requestEmailVerification({ email: 'buyer@example.test', challengeToken: 'turnstile-token' })

  assert.deepEqual(calls.map(({ url, options }) => [url, options.method, JSON.parse(options.body)]), [
    ['https://api.example.test/api/users/email/verification/confirm', 'POST', { email: 'buyer@example.test', code: '246810' }],
    ['https://api.example.test/api/users/email/verification/request', 'POST', { email: 'buyer@example.test' }],
    ['https://api.example.test/api/users/email/verification/request', 'POST', { email: 'buyer@example.test', challengeToken: 'turnstile-token' }],
  ])
})

test('FR-84: concurrent refresh calls share one in-flight refresh request', async () => {
  let calls = 0
  let release
  const pending = new Promise((resolve) => { release = resolve })
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async () => {
      calls += 1
      await pending
      return { ok: true, status: 200, json: async () => ({ accessToken: 'refreshed-token' }) }
    },
  })

  const first = client.refresh()
  const second = client.refresh()
  await Promise.resolve()
  assert.equal(calls, 1)
  release()
  assert.deepEqual(await Promise.all([first, second]), [
    { accessToken: 'refreshed-token' },
    { accessToken: 'refreshed-token' },
  ])
})

test('FR-84: an authenticated 401 silently refreshes once and retries once', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      if (url.endsWith('/users/auth/refresh')) {
        return { ok: true, status: 200, json: async () => ({ accessToken: 'refreshed-token' }) }
      }
      if (calls.filter((call) => call.url.endsWith('/orders/order-1/summary')).length === 1) {
        return { ok: false, status: 401, json: async () => ({ error: 'expired' }) }
      }
      return { ok: true, status: 200, json: async () => ({ orderId: 'order-1' }) }
    },
  })
  client.setAccessToken('expired-token')

  await client.getOrderSummary('order-1')

  assert.equal(calls.length, 3)
  assert.equal(calls[0].options.headers.Authorization, 'Bearer expired-token')
  assert.equal(calls[1].options.credentials, 'include')
  assert.equal(calls[1].options.headers.Authorization, undefined)
  assert.equal(calls[2].options.headers.Authorization, 'Bearer refreshed-token')
  client.clearAccessToken()
})

test('FR-83c/f: protected seller API requests use only the in-memory access token', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async () => ({ status: 'pending' }) }
    },
  })
  client.setAccessToken('short-lived-memory-token')
  await client.getSellerApplication()
  assert.equal(calls[0].url, 'https://api.example.test/api/users/me/seller-application')
  assert.equal(calls[0].options.headers.Authorization, 'Bearer short-lived-memory-token')
  client.clearAccessToken()
  await client.getSellerApplication()
  assert.equal(calls[1].options.headers.Authorization, undefined)
  assert.equal(Object.hasOwn(globalThis, 'localStorage'), false)
})

test('FR-74: listing image upload sends raw bytes with the in-memory bearer token', async () => {
  let call
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      call = { url, options }
      return { ok: true, status: 202, json: async () => ({ id: 'image-1', processing_state: 'pending' }) }
    },
  })
  const file = new Blob(['png-bytes'], { type: 'image/png' })
  client.setAccessToken('short-lived-memory-token')
  const uploaded = await client.uploadListingImage('listing-1', 'front', file)
  assert.equal(call.url, 'https://api.example.test/api/media/listings/listing-1/images?slot=front')
  assert.equal(call.options.method, 'POST')
  assert.equal(call.options.headers.Authorization, 'Bearer short-lived-memory-token')
  assert.equal(call.options.headers['Content-Type'], 'application/octet-stream')
  assert.equal(call.options.body, file)
  assert.equal(uploaded.processing_state, 'pending')
})

test('customer and moderation APIs use the existing authenticated routes', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async () => [] }
    },
  })
  client.setAccessToken('short-lived-memory-token')
  await client.getFavorites({ limit: 20 })
  await client.getConversationInbox()
  await client.getConversationMessages('conversation-1')
  await client.markConversationRead('conversation-1')
  await client.sendConversationMessage('conversation-1', 'Hello')
  await client.getNotifications({ unreadOnly: true })
  await client.markNotificationRead('notification-1')
  await client.getListingStatus('listing-1')
  await client.getManagedAttributeApprovalQueue()
  await client.approveManagedAttribute('attribute-1')
  await client.rejectManagedAttribute('attribute-2', 'Not an appropriate catalog value')

  assert.deepEqual(calls.map(({ url, options }) => [url, options.method]), [
    ['https://api.example.test/api/discovery/favorites?limit=20', 'GET'],
    ['https://api.example.test/api/negotiation/conversations', 'GET'],
    ['https://api.example.test/api/negotiation/conversations/conversation-1/messages', 'GET'],
    ['https://api.example.test/api/negotiation/conversations/conversation-1/read', 'PATCH'],
    ['https://api.example.test/api/negotiation/conversations/conversation-1/messages', 'POST'],
    ['https://api.example.test/api/notifications?unreadOnly=true', 'GET'],
    ['https://api.example.test/api/notifications/notification-1/read', 'PATCH'],
    ['https://api.example.test/api/discovery/listings/listing-1/status', 'GET'],
    ['https://api.example.test/api/catalog/attribute-approval-queue', 'GET'],
    ['https://api.example.test/api/catalog/attributes/attribute-1/approve', 'POST'],
    ['https://api.example.test/api/catalog/attributes/attribute-2/reject', 'POST'],
  ])
  assert.deepEqual(calls
    .filter(({ url, options }) => !url.endsWith('/discovery/listings/listing-1/status') && !options.headers.Authorization)
    .map(({ url }) => url), [])
})

test('Admin APIs call the existing protected routes with their exact methods and bodies', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async () => ({}) }
    },
  })
  client.setAccessToken('short-lived-memory-token')
  await client.getAdminOrders({ limit: 20, status: 'funded', before: 'cursor-id' })
  await client.getAdminOrder('order-1')
  await client.getAdminManualRefunds({ limit: 20, before: 'refund-cursor' })
  await client.getAdminManualRefund('refund-1')
  await client.getAdminRefundableBalance('order-1')
  await client.requestAdminManualRefund('order-1', { reason: 'Reviewed customer delivery concern.', stepUpGrant: 'request-grant' })
  await client.decideAdminManualRefund('refund-1', 'approve', { reason: 'Second Admin approved the request.', stepUpGrant: 'decision-grant' })
  await client.recordAdminHandover('order-1', { status: 'handed_to_delivery', courierPickupAt: '2026-11-07T10:00:00+00:00', handoverConfirmationNote: 'Courier picked up' })
  await client.markAdminOrderDelivered('order-1', { note: 'Delivery confirmed' })
  await client.releaseAdminOrderPayout('order-1', { payoutReference: 'ref-123', note: 'Manual transfer recorded' })
  await client.getAdminExceptions({ status: 'unresolved', kind: 'handover_after_cancel', limit: 100 })
  await client.resolveAdminException('exception-1', 'Resolution recorded')
  await client.getAdminDisputes({ status: 'open' })
  await client.getAdminDisputeEvidence('dispute-1')
  await client.resolveAdminDispute('dispute-1', {
    outcome: 'buyer_favor',
    amount: '4300.00',
    reason: 'Resolution recorded',
    sellerAtFault: false,
    stepUpGrant: 'refund-decide-grant',
  })
  client.clearAccessToken()

  assert.deepEqual(calls.map(({ url, options }) => [url, options.method]), [
    ['https://api.example.test/api/admin/orders?limit=20&status=funded&before=cursor-id', 'GET'],
    ['https://api.example.test/api/admin/orders/order-1', 'GET'],
    ['https://api.example.test/api/admin/refunds?limit=20&before=refund-cursor', 'GET'],
    ['https://api.example.test/api/admin/refunds/refund-1', 'GET'],
    ['https://api.example.test/api/admin/orders/order-1/refundable-balance', 'GET'],
    ['https://api.example.test/api/admin/orders/order-1/refunds', 'POST'],
    ['https://api.example.test/api/admin/refunds/refund-1/approve', 'POST'],
    ['https://api.example.test/api/admin/orders/order-1/delivery', 'PATCH'],
    ['https://api.example.test/api/admin/orders/order-1/delivered', 'POST'],
    ['https://api.example.test/api/admin/orders/order-1/payout/release', 'POST'],
    ['https://api.example.test/api/admin/order-exceptions?status=unresolved&kind=handover_after_cancel&limit=100', 'GET'],
    ['https://api.example.test/api/admin/order-exceptions/exception-1/resolve', 'POST'],
    ['https://api.example.test/api/disputes?status=open', 'GET'],
    ['https://api.example.test/api/disputes/dispute-1/evidence', 'GET'],
    ['https://api.example.test/api/disputes/dispute-1/resolve', 'POST'],
  ])
  assert.deepEqual(JSON.parse(calls[7].options.body), {
    status: 'handed_to_delivery',
    courierPickupAt: '2026-11-07T10:00:00+00:00',
    handoverConfirmationNote: 'Courier picked up',
  })
  assert.deepEqual(JSON.parse(calls[9].options.body), { payoutReference: 'ref-123', note: 'Manual transfer recorded' })
  assert.deepEqual(JSON.parse(calls[5].options.body), {
    reason: 'Reviewed customer delivery concern.',
    stepUpGrant: 'request-grant',
  })
  assert.deepEqual(JSON.parse(calls[6].options.body), {
    reason: 'Second Admin approved the request.',
    stepUpGrant: 'decision-grant',
  })
  assert.ok(calls.every(({ options }) => options.headers.Authorization?.startsWith('Bearer ')))
})

test('FR-48, FR-58, FR-65: payout Admin APIs use protected paths and keep step-up grants in JSON bodies', async () => {
  const calls = []
  const csv = 'payout_id,status,amount\r\npayout-1,paid,125.00\r\n'
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
        text: async () => csv,
      }
    },
  })

  client.setAccessToken('short-lived-memory-token')
  await client.getAdminPayoutSettings()
  await client.getAdminSellerPayouts({ status: 'failed', limit: 20 })
  await client.getAdminSellerPayout('payout-1')
  await client.approveAdminSellerPayout('payout-1', { stepUpGrant: 'approve-grant' })
  await client.markAdminSellerPayoutPaid('payout-1', {
    method: 'bank',
    transferReference: 'BANK-123',
    paidOn: '2026-11-16',
    note: 'Transfer recorded',
    stepUpGrant: 'paid-grant',
  })
  await client.markAdminSellerPayoutFailed('payout-1', { reason: 'Transfer returned', stepUpGrant: 'failed-grant' })
  await client.retryAdminSellerPayout('payout-1', { stepUpGrant: 'retry-grant' })
  assert.equal(await client.exportAdminSellerPayouts({
    status: 'paid',
    from: '2026-11-01',
    to: '2026-11-16',
    stepUpGrant: 'export-grant',
  }), csv)
  await client.getAdminHeldFunds({ state: 'held', needsDecision: 'true', limit: 100 })
  await client.decideAdminHeldFunds('held-1', {
    decision: 'keep_held',
    note: 'Identity review is pending.',
    stepUpGrant: 'held-grant',
  })
  await client.updateAdminCommission('6.50', 'commission-grant')
  client.clearAccessToken()

  assert.deepEqual(calls.map(({ url, options }) => [url, options.method]), [
    ['https://api.example.test/api/admin/payout-settings', 'GET'],
    ['https://api.example.test/api/admin/seller-payouts?status=failed&limit=20', 'GET'],
    ['https://api.example.test/api/admin/seller-payouts/payout-1', 'GET'],
    ['https://api.example.test/api/admin/seller-payouts/payout-1/approve', 'POST'],
    ['https://api.example.test/api/admin/seller-payouts/payout-1/paid', 'POST'],
    ['https://api.example.test/api/admin/seller-payouts/payout-1/failed', 'POST'],
    ['https://api.example.test/api/admin/seller-payouts/payout-1/retry', 'POST'],
    ['https://api.example.test/api/admin/seller-payouts/export', 'POST'],
    ['https://api.example.test/api/admin/held-funds?state=held&needsDecision=true&limit=100', 'GET'],
    ['https://api.example.test/api/admin/held-funds/held-1/decision', 'POST'],
    ['https://api.example.test/api/admin/fees/commission', 'PATCH'],
  ])
  assert.deepEqual(JSON.parse(calls[3].options.body), { stepUpGrant: 'approve-grant' })
  assert.deepEqual(JSON.parse(calls[4].options.body), {
    method: 'bank',
    transferReference: 'BANK-123',
    paidOn: '2026-11-16',
    note: 'Transfer recorded',
    stepUpGrant: 'paid-grant',
  })
  assert.deepEqual(JSON.parse(calls[7].options.body), {
    status: 'paid',
    from: '2026-11-01',
    to: '2026-11-16',
    stepUpGrant: 'export-grant',
  })
  assert.deepEqual(JSON.parse(calls[9].options.body), {
    decision: 'keep_held',
    note: 'Identity review is pending.',
    stepUpGrant: 'held-grant',
  })
  assert.deepEqual(JSON.parse(calls[10].options.body), { percent: '6.50', stepUpGrant: 'commission-grant' })
  assert.ok(calls.every(({ options }) => options.headers.Authorization === 'Bearer short-lived-memory-token'))
  assert.ok(calls.every(({ url }) => !url.includes('grant')))
  assert.equal(calls[7].options.headers.Accept.includes('text/csv'), true)
})

test('FR-48: seller payout history, proof, Admin reveal, and upload use authenticated routes', async () => {
  const calls = []
  const proof = new Blob(['proof'], { type: 'image/webp' })
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return {
        ok: true,
        status: 200,
        json: async () => ({ payouts: [], nextBefore: null }),
        blob: async () => proof,
      }
    },
  })
  client.setAccessToken('short-lived-memory-token')
  await client.getMyPayouts({ before: 'payout-2' })
  assert.equal(await client.getSellerPayoutProof('payout-2'), proof)
  await client.revealAdminSellerPayoutDetails({
    sellerId: 'seller-1',
    orderId: 'order-1',
    stepUpGrant: 'reveal-grant',
  })
  await client.uploadAdminSellerPayoutProof('payout-2', proof)

  assert.deepEqual(calls.map(({ url, options }) => [url, options.method]), [
    ['https://api.example.test/api/users/me/payouts?before=payout-2', 'GET'],
    ['https://api.example.test/api/users/me/payouts/payout-2/proof', 'GET'],
    ['https://api.example.test/api/admin/seller-payouts/reveal-details', 'POST'],
    ['https://api.example.test/api/admin/seller-payouts/payout-2/proof', 'POST'],
  ])
  assert.deepEqual(JSON.parse(calls[2].options.body), {
    sellerId: 'seller-1',
    orderId: 'order-1',
    stepUpGrant: 'reveal-grant',
  })
  assert.equal(calls[3].options.headers['Content-Type'], 'application/octet-stream')
  assert.equal(calls[3].options.body, proof)
  assert.ok(calls.every(({ options }) => options.headers.Authorization === 'Bearer short-lived-memory-token'))
  client.clearAccessToken()
})

test('FR-58: commission update includes its step-up grant and sends no request without one', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return new Response(JSON.stringify({ value: '6.50' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    },
  })
  client.setAccessToken('commission-test-token')
  await client.updateAdminCommission('6.50', 'commission-step-up-grant')
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    percent: '6.50',
    stepUpGrant: 'commission-step-up-grant',
  })
  assert.throws(
    () => client.updateAdminCommission('6.50'),
    /step-up grant is required/
  )
  assert.equal(calls.length, 1)
  client.clearAccessToken()
})

test('FR-48: payout CSV errors preserve structured API messages', async () => {
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async () => ({
      ok: false,
      status: 409,
      text: async () => JSON.stringify({ error: 'Export limit exceeded.' }),
    }),
  })

  await assert.rejects(client.exportAdminSellerPayouts({ stepUpGrant: 'export-grant' }), (error) => {
    assert.equal(error.status, 409)
    assert.deepEqual(error.payload, { error: 'Export limit exceeded.' })
    return true
  })
})

test('FR-34: seller order APIs use authenticated reads and cursor query parameters', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async () => ({ orders: [], nextBefore: null }) }
    },
  })
  client.setAccessToken('short-lived-memory-token')
  await client.getSellingOrders({ limit: 20, before: 'cursor-id' })
  await client.getSellingOrder('order-1')

  assert.deepEqual(calls.map(({ url, options }) => [url, options.method]), [
    ['https://api.example.test/api/orders/selling?limit=20&before=cursor-id', 'GET'],
    ['https://api.example.test/api/orders/selling/order-1', 'GET'],
  ])
  assert.ok(calls.every(({ options }) => options.headers.Authorization?.startsWith('Bearer ')))
})

test('FR-43, FR-43a, FR-43b: Buyer dispute filing sends reason and evidence to the authenticated route', async () => {
  let call
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      call = { url, options }
      return { ok: true, status: 201, json: async () => ({ id: 'dispute-1', status: 'open' }) }
    },
  })
  client.setAccessToken('short-lived-memory-token')

  await client.fileDispute('order-1', {
    reasonText: 'The delivered item differs from the listing',
    evidenceUrls: ['https://evidence.example/photo.jpg'],
  })

  assert.equal(call.url, 'https://api.example.test/api/disputes/orders/order-1')
  assert.equal(call.options.method, 'POST')
  assert.equal(call.options.headers.Authorization, 'Bearer short-lived-memory-token')
  assert.deepEqual(JSON.parse(call.options.body), {
    reasonText: 'The delivered item differs from the listing',
    evidenceUrls: ['https://evidence.example/photo.jpg'],
  })
})

test('FR-43, FR-43c, FR-27b: seller order mutation APIs use exact authenticated paths and bodies', async () => {
  const calls = []
  const client = createApiClient({
    baseUrl: 'https://api.example.test/api',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async () => ({}) }
    },
  })
  client.setAccessToken('seller-memory-token')

  await client.fileReturnRequest('order-1', { reason: 'The item arrived damaged.' })
  await client.respondToReturnRequest('return-1', 'I will provide a pickup response.')
  await client.submitCounterEvidence('dispute-1', {
    responseText: 'The listing accurately described the item.',
    evidenceUrls: ['https://evidence.example/counter.jpg'],
  })
  await client.addDisputeEvidence('dispute-1', { note: 'The buyer also confirmed the package condition.' })
  await client.addDisputeEvidence('dispute-2', { mediaReference: 'https://evidence.example/photo.jpg' })
  await client.getPartyDisputeEvidence('dispute-1')
  await client.withdrawDispute('dispute-1')
  await client.submitOrderReview('order-1', { rating: 5, itemRating: 4, body: 'Completed the handover promptly.' })
  await client.reportReview('review-1', 'This review contains inappropriate content.')
  await client.getSellerReviews('seller-1', { limit: 20, cursor: 'review-cursor' })

  assert.deepEqual(calls.map(({ url, options }) => [url, options.method]), [
    ['https://api.example.test/api/returns/orders/order-1', 'POST'],
    ['https://api.example.test/api/returns/return-1/respond', 'POST'],
    ['https://api.example.test/api/disputes/dispute-1/counter-evidence', 'POST'],
    ['https://api.example.test/api/disputes/dispute-1/evidence', 'POST'],
    ['https://api.example.test/api/disputes/dispute-2/evidence', 'POST'],
    ['https://api.example.test/api/disputes/dispute-1/party-evidence', 'GET'],
    ['https://api.example.test/api/disputes/dispute-1/withdraw', 'POST'],
    ['https://api.example.test/api/orders/order-1/reviews', 'POST'],
    ['https://api.example.test/api/reviews/review-1/reports', 'POST'],
    ['https://api.example.test/api/reviews/sellers/seller-1?limit=20&cursor=review-cursor', 'GET'],
  ])
  assert.deepEqual(JSON.parse(calls[0].options.body), { reason: 'The item arrived damaged.' })
  assert.deepEqual(JSON.parse(calls[1].options.body), { sellerNote: 'I will provide a pickup response.' })
  assert.deepEqual(JSON.parse(calls[2].options.body), {
    responseText: 'The listing accurately described the item.',
    evidenceUrls: ['https://evidence.example/counter.jpg'],
  })
  assert.deepEqual(JSON.parse(calls[3].options.body), { note: 'The buyer also confirmed the package condition.' })
  assert.deepEqual(JSON.parse(calls[4].options.body), { mediaReference: 'https://evidence.example/photo.jpg' })
  assert.deepEqual(JSON.parse(calls[6].options.body), {})
  assert.deepEqual(JSON.parse(calls[7].options.body), {
    rating: 5,
    itemRating: 4,
    body: 'Completed the handover promptly.',
  })
  assert.deepEqual(JSON.parse(calls[8].options.body), { reason: 'This review contains inappropriate content.' })
  assert.ok(calls.slice(0, 9).every(({ options }) => options.headers.Authorization === 'Bearer seller-memory-token'))
  assert.equal(calls[9].options.headers.Authorization, undefined)

  let requestCount = calls.length
  assert.throws(() => client.respondToReturnRequest('return-1', 'xx'), /3 to 300/)
  assert.throws(() => client.submitOrderReview('order-1', { rating: 0 }), /1 to 5/)
  assert.throws(() => client.submitOrderReview('order-1', { rating: 5, itemRating: 0 }), /1 to 5/)
  assert.throws(() => client.addDisputeEvidence('dispute-1', { note: 'no' }), /3 to 500/)
  assert.equal(calls.length, requestCount)
})
