import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const [accountSource, adminAppSource, listingSource, appSource, authScreenSource, orderSource, apiSource, backendListingSource, sellerDashboardSource, adminDisputesSource, adminOrdersSource, editDraftFormSource, draftPhotoSource] = await Promise.all([
  readFile(new URL('../AccountWorkspace.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../AdminApp.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../ListingWorkspace.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../App.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../AuthScreen.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../OrderPage.jsx', import.meta.url), 'utf8'),
  readFile(new URL('./api.js', import.meta.url), 'utf8'),
  readFile(new URL('../../../backend/src/modules/listings.service.js', import.meta.url), 'utf8'),
  readFile(new URL('../SellerDashboard.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../AdminDisputes.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../AdminOrders.jsx', import.meta.url), 'utf8'),
  readFile(new URL('./editDraftForm.js', import.meta.url), 'utf8'),
  readFile(new URL('./draftPhotos.js', import.meta.url), 'utf8'),
])

test('FR-53: seller application review is routed to Admin, not the buyer account page', () => {
  assert.match(adminAppSource, /path === '\/admin\/seller-applications'/)
  assert.doesNotMatch(accountSource, /AdminSellerApplications|api\.getAdminApplications|api\.reviewSellerApplication|Seller applications queue/i)
})

test('FR-08: listing form submits pass through the single-flight guard', () => {
  const submitHandler = listingSource.match(/function createAndSubmit\(event\) \{[\s\S]*?\n  \}/)?.[0]
  assert.ok(submitHandler)
  assert.match(listingSource, /<form id="create-listing"[^>]*onSubmit=\{createAndSubmit\}/)
  assert.match(submitHandler, /return submitListingOnce\(\(\) => createListingOnce\(formElement\)\)/)
})

test('FR-74: front, back, and detail photo inputs are required', () => {
  assert.match(draftPhotoSource, /slot: 'front', label: 'Front \(required\)'[\s\S]*slot: 'back', label: 'Back \(required\)'[\s\S]*slot: 'other', label: 'Other \/ detail \(required\)'/)
  assert.match(listingSource, /DRAFT_PHOTO_SLOTS\.map\(\(\{ slot, label \}\) => \[slot, label\]\)/)
  assert.match(listingSource, /required={!slot\.startsWith\('optional'\)}/)
})

test('FR-83c: /login does not redirect to /account while authenticator enrollment is required', () => {
  assert.match(appSource, /sessionState === 'enrollmentRequired'/)
  assert.match(authScreenSource, /if \(path !== '\/login' \|\| !hasAccessToken \|\| loginRedirected\.current\)/)
  assert.match(authScreenSource, /poshaak:auth-changed/)
})

test('FR-83c: admin routes render before protected session loading and skip mount refresh', () => {
  const adminBranchIndex = appSource.indexOf("if (path === '/admin' || path.startsWith('/admin/'))")
  const loadingIndex = appSource.indexOf("if (sessionState === 'loading' && !publicRoute)")
  assert.ok(adminBranchIndex >= 0)
  assert.ok(loadingIndex > adminBranchIndex)
  assert.match(appSource, /if \(currentPath === '\/admin' \|\| currentPath\.startsWith\('\/admin\/'\)\) return undefined/)
})

test('public routes render during session restore while protected routes retain a page skeleton', () => {
  assert.match(appSource, /if \(sessionState === 'loading' && !publicRoute\) \{\s*return <SiteLayout sessionChecking><SessionSkeleton \/><\/SiteLayout>/)
  assert.match(appSource, /const publicRoute = isPublicRoute\(path\) &&\s*!\(path === '\/' && new URLSearchParams\(window\.location\.search\)\.has\('paymentReturn'\)\)/)
  assert.match(appSource, /sessionChecking=\{sessionState === 'loading'\}/)
  assert.doesNotMatch(appSource, /if \(sessionState === 'loading'\) \{\s*return <main className="route-loading" role="status">Restoring your account session/)
  assert.doesNotMatch(authScreenSource, /api\.refresh\(/)
})

test('FR-83c: post-sign-in navigation uses the returnTo helper in normal and enrollment flows', () => {
  assert.match(appSource, /postSignInDestination\(window\.location\.search\)/)
  assert.equal((appSource.match(/postSignInDestination\(window\.location\.search\)/g) || []).length, 2)
  assert.doesNotMatch(appSource, /replaceState\(\{\}, '', '\/account'\)/)
})

test('FR-83c: AuthScreen waits for App session restore without issuing a duplicate refresh', () => {
  assert.match(authScreenSource, /const hasAccessToken = Boolean\(accessToken \|\| \(!sessionChecking && api\.isAuthenticated\(\)\)\)/)
  assert.doesNotMatch(authScreenSource, /api\.refresh\(/)
  assert.match(authScreenSource, /useState\(\(\) => \(api\.isAuthenticated\(\) \? 'session' : ''\)\)/)
  assert.match(appSource, /if \(syncInFlight\.current\) return/)
})

test('FR-83c: every App session eventKind is covered by the sessionSync table test', async () => {
  const eventKinds = [...appSource.matchAll(/eventKind:\s*'([^']+)'/g)].map((match) => match[1])
  const tableTest = await readFile(new URL('./sessionSync.test.js', import.meta.url), 'utf8')
  for (const eventKind of new Set(eventKinds)) {
    assert.ok(tableTest.includes(`eventKind: '${eventKind}'`) || tableTest.includes(`['${eventKind}'`), `missing table coverage for ${eventKind}`)
  }
})

test('FR-83c: mount-refresh success has an explicit sessionSync branch', async () => {
  const sessionSource = await readFile(new URL('./sessionSync.js', import.meta.url), 'utf8')
  assert.match(sessionSource, /eventKind === 'mount-refresh' && outcome\?\.ok/)
})

test('FR-83c: AuthScreen clears its local session on sign-out without dispatching', () => {
  const authChangedEffect = authScreenSource.match(/useEffect\(\(\) => \{\s*const onAuthChanged = \(\) => \{[\s\S]*?\n  \}, \[\]\)/)?.[0]
  assert.ok(authChangedEffect)
  assert.match(authChangedEffect, /window\.addEventListener\('poshaak:auth-changed', onAuthChanged\)/)
  assert.match(authChangedEffect, /if \(!api\.isAuthenticated\(\)\) setAccessToken\(''\)/)
  assert.doesNotMatch(authChangedEffect, /dispatchEvent/)
})

test('FR-83c: App sign-out dispatches popstate after replacing the route', () => {
  const signOut = appSource.match(/async function signOut\(\) \{[\s\S]*?\n  \}/)?.[0]
  assert.ok(signOut)
  assert.match(signOut, /window\.dispatchEvent\(new Event\('poshaak:auth-changed'\)\)/)
  const replaceIndex = signOut.indexOf("window.history.replaceState({}, '', '/login')")
  const popStateIndex = signOut.indexOf("window.dispatchEvent(new PopStateEvent('popstate'))")
  assert.ok(replaceIndex >= 0)
  assert.ok(popStateIndex > replaceIndex)
})

test('FR-83c: signed-in /login redirects once using a safe replaced destination', () => {
  const redirectEffect = authScreenSource.match(/useEffect\(\(\) => \{\s*if \(path !== '\/login' \|\| !hasAccessToken \|\| loginRedirected\.current\) return undefined[\s\S]*?\n  \}, \[path, hasAccessToken\]\)/)?.[0]
  assert.ok(redirectEffect)
  assert.match(redirectEffect, /postSignInDestination\(window\.location\.search\)/)
  assert.match(redirectEffect, /window\.history\.replaceState/)
  assert.match(redirectEffect, /path !== '\/login'/)
})

test('FR-43: buyer refund outcomes replace delivered and return sections', () => {
  assert.match(orderSource, /const buyerFavourRefund = \['buyer_favor', 'split'\]\.includes\(disputeOutcome\)/)
  assert.match(orderSource, /buyerFavourRefund \? refundTitle : statusMessage\.title/)
  assert.match(orderSource, /\{!buyerFavourRefund && <section className="seller-flow-section" aria-labelledby="return-title">/)
  assert.match(orderSource, /summary\.disputeFiling\?\.canFileDispute && !buyerFavourRefund/)
})

test('FR-43: empty dispute and review sections are gated by available content or actions', () => {
  assert.match(orderSource, /const canUseDispute =/)
  assert.match(orderSource, /\{canUseDispute && <section className="seller-flow-section" aria-labelledby="dispute-title">/)
  assert.match(orderSource, /const canUseReview =/)
  assert.match(orderSource, /\{canUseReview && <section className="seller-flow-section" aria-labelledby="review-title">/)
})

test('FR-20, FR-90: draft listing update and delete API contracts use PATCH and DELETE', () => {
  assert.match(apiSource, /updateListing:\s*\(id,\s*patch\)\s*=>\s*send\('PATCH',\s*`listings\/\$\{encodeURIComponent\(id\)\}`, patch/)
  assert.match(apiSource, /deleteListing:\s*\(id\)\s*=>\s*send\('DELETE',\s*`listings\/\$\{encodeURIComponent\(id\)\}`/)
})

test('FR-20, FR-90: seller UI exposes edit and delete only for draft listings', () => {
  assert.match(listingSource, /item\.status === 'draft' && <button[\s\S]*Edit draft/)
  assert.match(listingSource, /item\.status === 'draft' && <button[\s\S]*Delete draft/)
  assert.match(listingSource, /deleteDraftId === item\.id/)
  assert.match(listingSource, /Confirm delete/)
})

test('FR-20: draft editor fields match backend editable and managed constants', () => {
  for (const field of ['title', 'mainCategoryId', 'subCategoryId', 'sizeOptionId', 'condition', 'replicaDisclosure', 'askingPrice', 'description', 'embellishmentDetail', 'seoChoice', 'seoTitle', 'seoDescription']) {
    assert.match(backendListingSource, new RegExp(`\\['${field}'`))
    assert.ok(listingSource.includes(`name="${field}"`))
  }
  assert.match(listingSource, /name=\{choiceField\}/)
  for (const [choice, custom, id, value] of [
    ['colorChoice', 'colorCustom', 'colorId', 'color'],
    ['fabricChoice', 'fabricCustom', 'fabricId', 'fabricMaterial'],
    ['brandChoice', 'brandCustom', 'brandId', 'brand'],
  ]) {
    assert.ok(editDraftFormSource.includes(`'${choice}', '${custom}', '${id}', '${value}'`))
  }
  assert.match(backendListingSource, /MANAGED_ATTRIBUTE_INPUTS = Object\.freeze/)
})

test('FR-20: dashboard Continue listing opens the selected draft editor', () => {
  assert.match(sellerDashboardSource, /listing\.status === 'draft' \? `\/seller\/listings\?draft=\$\{encodeURIComponent\(listing\.id\)\}#edit-draft`/)
  assert.match(listingSource, /new URLSearchParams\(window\.location\.search\)\.get\('draft'\)/)
})

test('FR-83c: signed-in non-admin /admin stays authenticated and shows access denied', () => {
  assert.match(adminAppSource, /error\?\.status === 403 && api\.isAuthenticated\(\)/)
  assert.match(adminAppSource, /setSessionState\('ready'\)/)
  assert.doesNotMatch(adminAppSource, /This account cannot use the Admin area/)
  assert.match(adminAppSource, /You don't have access to this page/)
  assert.match(adminAppSource, /Back to your home/)
})

test('FR-44, FR-45: Admin dispute cards support both reasons, seller response, evidence, and page-level success', () => {
  assert.match(adminDisputesSource, /reasonText \|\| dispute\.reason_text/)
  assert.match(adminDisputesSource, /sellerResponseText \|\| dispute\.seller_response_text/)
  assert.match(adminDisputesSource, /uploaded_by/)
  assert.match(adminDisputesSource, /resolutionNotice/)
  assert.match(adminDisputesSource, /<form className="admin-form admin-inline-confirm" noValidate/)
  assert.match(adminDisputesSource, /outcome !== 'seller_favor' && <label/)
  assert.match(adminDisputesSource, /Tick 'Seller at fault' to include the delivery fee in the refund/)
})

test('FR-68: refunded Admin orders show item refund and full-refund payout status', () => {
  assert.match(adminOrdersSource, /Refunded PKR/)
  assert.match(adminOrdersSource, /Fully refunded\. No seller payout is due/)
  assert.match(adminOrdersSource, /refund\.status === 'succeeded'/)
})

test('FR-65: hold window and complaint window use singular day grammar', () => {
  assert.match(adminOrdersSource, /holdWindowDays === 1 \? 'day' : 'days'/)
  assert.match(adminOrdersSource, /complaintWindowDays === 1 \? 'day' : 'days'/)
})
