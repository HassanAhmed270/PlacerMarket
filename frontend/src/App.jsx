import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { SiteLayout } from './SiteLayout.jsx'
import HomePage from './HomePage.jsx'
import AuthScreen from './AuthScreen.jsx'
import { api } from './lib/api.js'
import { getBuyDestination } from './lib/browse.js'
import { canAccess, isPublicRoute } from './lib/navigation.js'
import { decideSessionSync, postSignInDestination } from './lib/sessionSync.js'
import AuthenticatorSetup from './AuthenticatorSetup.jsx'
import './App.css'

const SearchPage = lazy(() => import('./SearchPage.jsx'))
const PublicListingDetail = lazy(() => import('./PublicListingDetail.jsx'))
const CategoryPage = lazy(() => import('./CategoryPage.jsx'))
const ProtectedWorkspace = lazy(() => import('./ListingWorkspace.jsx'))
const ProtectedCustomerWorkspace = lazy(() => import('./CustomerWorkspace.jsx'))
const StaticPage = lazy(() => import('./StaticPage.jsx'))
const CheckoutPage = lazy(() => import('./CheckoutPage.jsx'))
const OrderPage = lazy(() => import('./OrderPage.jsx'))
const DisputePage = lazy(() => import('./DisputePage.jsx'))
const MyOrdersPage = lazy(() => import('./MyOrdersPage.jsx'))
const SellerOrdersPage = lazy(() => import('./SellerOrdersPage.jsx'))
const SellerOrderPage = lazy(() => import('./SellerOrderPage.jsx'))
const PaymentReturnPage = lazy(() => import('./PaymentReturnPage.jsx'))
const AdminApp = lazy(() => import('./AdminApp.jsx'))
const SellerDashboard = lazy(() => import('./SellerDashboard.jsx'))
const SellerAreaShell = lazy(() => import('./SellerDashboard.jsx').then((module) => ({ default: module.SellerAreaShell })))
const SellEntry = lazy(() => import('./SellerDashboard.jsx').then((module) => ({ default: module.SellEntry })))
const BecomeSellerPage = lazy(() => import('./SellerDashboard.jsx').then((module) => ({ default: module.BecomeSellerPage })))

const authRoutes = new Set(['/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/account'])
const staticPageRoutes = new Set(['/about', '/how-it-works', '/terms', '/privacy', '/help', '/contact'])

function CheckoutSoonPage() {
  const [allowed, setAllowed] = useState(api.isAuthenticated())
  const [error, setError] = useState('')
  const listingPath = new URLSearchParams(window.location.search).get('listing') || '/'

  useEffect(() => {
    if (allowed) return undefined
    let active = true
    api.refresh().then((result) => {
      if (!active) return
      api.setAccessToken(result.accessToken)
      setAllowed(true)
    }).catch((cause) => {
      if (!active) return
      if (cause.status === 401 || cause.status === 403) {
        const destination = getBuyDestination({ authenticated: false, listingPath })
        window.location.replace(destination.url)
      } else {
        setError(cause.message)
      }
    })
    return () => { active = false }
  }, [allowed, listingPath])

  if (!allowed) return <main className="route-loading" role="status">{error || 'Checking your account…'}</main>
  return <main className="checkout-soon"><p className="eyebrow">Poshaak marketplace</p><h1>Payments are off</h1><p>No reservation or payment has been made. Please return to the listing and try again later.</p><a className="button button-secondary" href={listingPath.startsWith('/listing/') && !listingPath.startsWith('//') ? listingPath : '/'}>Return to listing</a></main>
}

function SessionSkeleton() {
  return (
    <main className="session-skeleton" role="status" aria-label="Restoring your account session">
      <span className="sr-only">Restoring your account session…</span>
      <div className="session-skeleton-content" aria-hidden="true">
        <span className="session-skeleton-line session-skeleton-title" />
        <div className="session-skeleton-columns">
          <section className="session-skeleton-panel">
            <span className="session-skeleton-line" />
            <span className="session-skeleton-line session-skeleton-short" />
            <span className="session-skeleton-block" />
          </section>
          <aside className="session-skeleton-panel session-skeleton-aside">
            <span className="session-skeleton-line" />
            <span className="session-skeleton-line session-skeleton-short" />
            <span className="session-skeleton-block session-skeleton-short" />
          </aside>
        </div>
      </div>
    </main>
  )
}

function App() {
  const [path, setPath] = useState(window.location.pathname)
  const [user, setUser] = useState(null)
  const [sessionState, setSessionState] = useState('loading')
  const [sessionError, setSessionError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const [sessionRetry, setSessionRetry] = useState(0)
  const syncInFlight = useRef(false)
  const userLoaded = useRef(false)

  useEffect(() => {
    const onPopState = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    let active = true
    async function syncUser(event) {
      if (syncInFlight.current) return
      const freshSignIn = Boolean(event?.detail?.freshSignIn)
      if (!api.isAuthenticated()) {
        const decision = decideSessionSync({ eventKind: 'auth-changed', tokenPresent: false })
        if (!active) return
        if (decision.clearToken) api.clearAccessToken()
        setUser(decision.user)
        userLoaded.current = false
        setSessionState(decision.sessionState)
        return
      }
      syncInFlight.current = true
      const loading = decideSessionSync({
        eventKind: 'auth-changed',
        tokenPresent: true,
        freshSignIn,
        userLoaded: userLoaded.current,
      })
      if (!active) return
      if (!freshSignIn) {
        setSessionState('ready')
      } else {
        setUser(loading.user)
      }
      setSessionState(loading.sessionState)
      setSessionError('')
      try {
        const currentUser = await api.getMe()
        if (!active) return
        const decision = decideSessionSync({
          eventKind: 'getMe',
          freshSignIn,
          outcome: { ok: true, user: currentUser },
        })
        setUser(decision.user)
        userLoaded.current = true
        setSessionError('')
        setSessionState(decision.sessionState)
        if (decision.sessionState === 'ready' && freshSignIn) {
          const destination = postSignInDestination(window.location.search)
          window.history.replaceState({}, '', destination)
          setPath(destination)
        }
      } catch (cause) {
        if (!active) return
        const decision = decideSessionSync({
          eventKind: 'getMe',
          freshSignIn,
          outcome: {
            status: cause.status,
            message: cause.payload?.error || cause.message,
            payload: cause.payload,
          },
        })
        if (decision.clearToken) api.clearAccessToken()
        if (decision.sessionState === 'enrollmentRequired') {
          setUser(decision.user)
          setSessionState(decision.sessionState)
        } else if (!freshSignIn && (decision.status === 401 || decision.status === 403)) {
          setUser(null)
          userLoaded.current = false
          setSessionState('ready')
        } else if (!freshSignIn) {
          setSessionError(cause.payload?.error || cause.message || 'We could not refresh your account.')
          setSessionState('ready')
        } else {
          setUser(decision.user)
          setSessionError(decision.status
            ? `We could not load your account (HTTP ${decision.status}).`
            : cause.payload?.error || cause.message || 'We could not load your account.')
          setSessionState(decision.sessionState)
        }
      } finally {
        syncInFlight.current = false
      }
    }
    window.addEventListener('poshaak:auth-changed', syncUser)
    return () => {
      active = false
      window.removeEventListener('poshaak:auth-changed', syncUser)
    }
  }, [])

  useEffect(() => {
    const currentPath = window.location.pathname
    if (currentPath === '/admin' || currentPath.startsWith('/admin/')) return undefined
    let active = true
    api.refresh().then(async (session) => {
      api.setAccessToken(session.accessToken)
      try {
        const currentUser = await api.getMe()
        if (!active) return
        const decision = decideSessionSync({
          eventKind: 'mount-refresh',
          outcome: { ok: true, user: currentUser },
        })
        setUser(decision.user)
        userLoaded.current = true
        setSessionError('')
        setSessionState(decision.sessionState)
      } catch (cause) {
        if (!active) return
        const decision = decideSessionSync({
          eventKind: 'mount-refresh',
          outcome: {
            status: cause.status,
            message: cause.payload?.error || cause.message,
            payload: cause.payload,
          },
        })
        if (decision.clearToken) api.clearAccessToken()
        setUser(decision.user)
        setSessionError(decision.status
          ? `We could not load your account (HTTP ${decision.status}).`
          : cause.payload?.error || cause.message || 'We could not restore your session.')
        setSessionState(decision.sessionState)
      }
    }).catch((cause) => {
      if (!active) return
      const decision = decideSessionSync({
        eventKind: 'mount-refresh',
        outcome: {
          status: cause.status,
          message: cause.payload?.error || cause.message,
          payload: cause.payload,
        },
      })
      if (decision.clearToken) api.clearAccessToken()
      setUser(decision.user)
      setSessionError(decision.status
        ? `We could not restore your session (HTTP ${decision.status}).`
        : cause.payload?.error || cause.message || 'We could not restore your session.')
      setSessionState(decision.sessionState)
    })
    return () => { active = false }
  }, [sessionRetry])

  async function signOut() {
    setSignOutError('')
    try {
      await api.logout()
    } catch (cause) {
      setSignOutError(cause.payload?.error || cause.message || 'Server sign-out could not be confirmed.')
    }
    api.clearAccessToken()
    window.dispatchEvent(new Event('poshaak:auth-changed'))
    setUser(null)
    userLoaded.current = false
    setSessionState('ready')
    window.history.replaceState({}, '', '/login')
    setPath('/login')
    window.dispatchEvent(new PopStateEvent('popstate'))
  }

  if (path === '/admin' || path.startsWith('/admin/')) {
    return (
      <Suspense fallback={<main className="route-loading" role="status">Loading Admin area…</main>}>
        <AdminApp path={path} />
      </Suspense>
    )
  }

  const publicRoute = isPublicRoute(path) &&
    !(path === '/' && new URLSearchParams(window.location.search).has('paymentReturn'))

  if (sessionState === 'loading' && !publicRoute) {
    return <SiteLayout sessionChecking><SessionSkeleton /></SiteLayout>
  }
  if (sessionState === 'enrollmentRequired') {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <p className="eyebrow">Secure account access</p>
          <h1>Set up your authenticator</h1>
          <p>Your seller account needs an authenticator app before you can continue.</p>
          <AuthenticatorSetup
            onConfirmed={async () => {
              try {
                const currentUser = await api.getMe()
                setUser(currentUser)
                setSessionError('')
              } catch (cause) {
                setSessionError(cause.payload?.error || cause.message || 'We could not load your account.')
              }
            }}
            onSaved={async () => {
              setSessionState('loading')
              try {
                const currentUser = await api.getMe()
                setUser(currentUser)
                setSessionError('')
                setSessionState('ready')
                const destination = postSignInDestination(window.location.search)
                window.history.replaceState({}, '', destination)
                setPath(destination)
              } catch (cause) {
                setSessionError(cause.payload?.error || cause.message || 'We could not load your account.')
                setSessionState('error')
              }
            }}
          />
          <button className="button button-secondary" type="button" onClick={signOut}>Sign out</button>
        </section>
      </main>
    )
  }
  if (sessionState === 'error') {
    return <main className="route-loading">
      <p role="alert">{sessionError}</p>
      <button className="text-button" type="button" onClick={() => { setSessionState('loading'); setSessionRetry((value) => value + 1) }}>Retry</button>
      <button className="text-button" type="button" onClick={signOut}>Sign in again</button>
    </main>
  }

  let page
  if (!canAccess(path, user)) {
    const signedOut = !user
    const destination = path.startsWith('/seller') ? '/sell' : '/'
    page = <main className="unavailable-page">
      <p className="eyebrow">Account access</p>
      <h1>{signedOut ? 'Sign in to continue' : "You don't have access to this page"}</h1>
      <p>{signedOut ? 'Sign in to open this account area.' : 'This area is not available for your account role.'}</p>
      {signedOut
        ? <a className="button button-primary" href={`/login?${new URLSearchParams({ returnTo: path })}`}>Sign in</a>
        : <a className="button button-secondary" href={destination}>{destination === '/sell' ? 'Sell with us' : 'Return home'}</a>}
    </main>
  } else if (authRoutes.has(path)) {
    page = <AuthScreen sessionChecking={sessionState === 'loading'} />
  } else if (path === '/') {
    const paymentReturn = new URLSearchParams(window.location.search).get('paymentReturn')
    page = paymentReturn ? <PaymentReturnPage orderId={paymentReturn} /> : <HomePage user={user} />
  } else if (path === '/favorites' || path === '/inbox' || path === '/notifications') {
    page = <ProtectedCustomerWorkspace path={path} />
  } else if (/^\/inbox\/team\/[^/]+$/.test(path)) {
    page = <ProtectedCustomerWorkspace path={path} teamThreadId={decodeURIComponent(path.slice('/inbox/team/'.length))} />
  } else if (/^\/inbox\/[^/]+$/.test(path)) {
    page = <ProtectedCustomerWorkspace path={path} conversationId={decodeURIComponent(path.slice('/inbox/'.length))} />
  } else if (staticPageRoutes.has(path)) {
    page = <StaticPage page={path.slice(1)} />
  } else if (path === '/search') {
    page = <SearchPage />
  } else if (path === '/categories') {
    page = <CategoryPage />
  } else if (path === '/checkout/soon') {
    page = <CheckoutSoonPage />
  } else if (/^\/checkout\/[^/]+$/.test(path)) {
    page = <CheckoutPage listingId={decodeURIComponent(path.slice('/checkout/'.length))} />
  } else if (path === '/orders') {
    page = <MyOrdersPage />
  } else if (path === '/seller/orders') {
    page = <SellerAreaShell user={user} path={path}><SellerOrdersPage /></SellerAreaShell>
  } else if (/^\/seller\/orders\/[^/]+$/.test(path)) {
    const sellerOrderId = decodeURIComponent(path.slice('/seller/orders/'.length))
    page = <SellerAreaShell user={user} path={path}><SellerOrderPage key={sellerOrderId} orderId={sellerOrderId} /></SellerAreaShell>
  } else if (/^\/orders\/[^/]+\/payment-return$/.test(path)) {
    page = <PaymentReturnPage orderId={decodeURIComponent(path.split('/')[2])} />
  } else if (/^\/orders\/[^/]+\/report-problem$/.test(path)) {
    page = <DisputePage orderId={decodeURIComponent(path.split('/')[2])} />
  } else if (/^\/orders\/[^/]+$/.test(path)) {
    page = <OrderPage orderId={decodeURIComponent(path.slice('/orders/'.length))} />
  } else if (path === '/seller/listings') {
    const workspace = <ProtectedWorkspace path={path} onSignOut={signOut} />
    page = user?.role === 'seller' || user?.role === 'admin'
      ? <SellerAreaShell user={user} path={path}>{workspace}</SellerAreaShell>
      : workspace
  } else if (path === '/moderation') {
    page = (
      <ProtectedWorkspace
        path={path}
        role={user?.role}
        onSignOut={async () => {
          const { api } = await import('./lib/api.js')
          await api.logout()
          api.clearAccessToken()
          window.location.assign('/login')
        }}
      />
    )
  } else if (path === '/sell') {
    page = <SellEntry user={user} />
  } else if (path === '/sell/become-a-seller') {
    page = <BecomeSellerPage user={user} />
  } else if (path === '/seller') {
    page = <SellerAreaShell user={user} path={path}><SellerDashboard user={user} /></SellerAreaShell>
  } else {
    const categoryCity = /^\/category\/([^/]+)\/city\/([^/]+)$/.exec(path)
    const categorySub = /^\/category\/([^/]+)\/([^/]+)$/.exec(path)
    const categoryMain = /^\/category\/([^/]+)$/.exec(path)
    const publicListing = /^\/listing\/([^/]+)$/.exec(path)
    if (publicListing) page = <PublicListingDetail id={decodeURIComponent(publicListing[1])} />
    else if (categoryCity) page = <CategoryPage mainCategoryId={decodeURIComponent(categoryCity[1])} cityId={decodeURIComponent(categoryCity[2])} />
    else if (categorySub) page = <CategoryPage mainCategoryId={decodeURIComponent(categorySub[1])} subCategoryId={decodeURIComponent(categorySub[2])} />
    else if (categoryMain) page = <CategoryPage mainCategoryId={decodeURIComponent(categoryMain[1])} />
    else page = <main className="unavailable-page"><p className="eyebrow">Poshaak marketplace</p><h1>Page unavailable</h1><p>This page could not be found.</p><a href="/">Return home</a></main>
  }

  return (
    <SiteLayout user={user} onSignOut={signOut} signOutError={signOutError} sessionChecking={sessionState === 'loading'}>
      <Suspense fallback={<main className="route-loading" role="status">Loading page…</main>}>
        {page}
      </Suspense>
    </SiteLayout>
  )
}

export default App
