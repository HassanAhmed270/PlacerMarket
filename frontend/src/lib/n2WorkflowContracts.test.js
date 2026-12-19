import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const [accountSource, adminAppSource, listingSource, appSource, authScreenSource, orderSource] = await Promise.all([
  readFile(new URL('../AccountWorkspace.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../AdminApp.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../ListingWorkspace.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../App.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../AuthScreen.jsx', import.meta.url), 'utf8'),
  readFile(new URL('../OrderPage.jsx', import.meta.url), 'utf8'),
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
  assert.match(listingSource, /\['front', 'Front \(required\)'\][\s\S]*\['back', 'Back \(required\)'\][\s\S]*\['other', 'Other \/ detail \(required\)'\]/)
  assert.match(listingSource, /required={!slot\.startsWith\('optional'\)}/)
})

test('FR-83c: /login does not redirect to /account while authenticator enrollment is required', () => {
  assert.match(appSource, /sessionState === 'enrollmentRequired'/)
  assert.match(authScreenSource, /if \(path !== '\/login' \|\| !accessToken \|\| loginRedirected\.current\)/)
  assert.match(authScreenSource, /poshaak:auth-changed/)
})

test('FR-83c: admin routes render before session loading and skip mount refresh', () => {
  const adminBranchIndex = appSource.indexOf("if (path === '/admin' || path.startsWith('/admin/'))")
  const loadingIndex = appSource.indexOf("if (sessionState === 'loading')")
  assert.ok(adminBranchIndex >= 0)
  assert.ok(loadingIndex > adminBranchIndex)
  assert.match(appSource, /if \(currentPath === '\/admin' \|\| currentPath\.startsWith\('\/admin\/'\)\) return undefined/)
})

test('FR-83c: post-sign-in navigation uses the returnTo helper in normal and enrollment flows', () => {
  assert.match(appSource, /postSignInDestination\(window\.location\.search\)/)
  assert.equal((appSource.match(/postSignInDestination\(window\.location\.search\)/g) || []).length, 2)
  assert.doesNotMatch(appSource, /replaceState\(\{\}, '', '\/account'\)/)
})

test('FR-83c: AuthScreen mount restore does not dispatch and App guards sync re-entry', () => {
  assert.match(authScreenSource, /if \(api\.isAuthenticated\(\)\) return undefined/)
  const restoreEffect = authScreenSource.match(/useEffect\(\(\) => \{\s*if \(path !== '\/login'.*?\n  \}, \[path\]\)/s)?.[0]
  assert.ok(restoreEffect)
  assert.doesNotMatch(restoreEffect, /acceptAccessToken|poshaak:auth-changed/)
  assert.match(authScreenSource, /useState\(\(\) => \(api\.isAuthenticated\(\) \? 'session' : ''\)\)/)
  assert.match(restoreEffect, /if \(api\.isAuthenticated\(\)\) return undefined/)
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
  const redirectEffect = authScreenSource.match(/useEffect\(\(\) => \{\s*if \(path !== '\/login' \|\| !accessToken \|\| loginRedirected\.current\) return undefined[\s\S]*?\n  \}, \[path, accessToken\]\)/)?.[0]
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
