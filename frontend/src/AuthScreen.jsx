import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { api } from './lib/api.js'
import { buildRegistrationPayload } from './lib/authForm.js'
import { postSignInDestination } from './lib/sessionSync.js'
import { isTurnstileEnabled, submitWithTurnstile, withChallengeToken } from './lib/turnstile.js'
import { humanizeError } from './lib/humanizeError.js'
import { useToast } from './components/toastContext.js'

const AccountWorkspace = lazy(() => import('./AccountWorkspace.jsx'))

function AuthScreen({ sessionChecking = false }) {
  const toast = useToast()
  const [path, setPath] = useState(window.location.pathname)
  const [verificationEmail, setVerificationEmail] = useState(() => new URLSearchParams(window.location.search).get('email') || '')
  const [verificationEmailLocked, setVerificationEmailLocked] = useState(() => Boolean(new URLSearchParams(window.location.search).get('email')))
  const [resendSeconds, setResendSeconds] = useState(0)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [challenge, setChallenge] = useState(null)
  const [challengeRequired, setChallengeRequired] = useState(false)
  const [challengeCredentials, setChallengeCredentials] = useState(null)
  const [staffFactor, setStaffFactor] = useState(false)
  const [attemptId, setAttemptId] = useState('')
  const [accessToken, setAccessToken] = useState(() => (api.isAuthenticated() ? 'session' : ''))
  const [busy, setBusy] = useState(false)
  const [challengeToken, setChallengeToken] = useState('')
  const [cities, setCities] = useState([])
  const [cityState, setCityState] = useState(() => window.location.pathname === '/register' ? 'loading' : 'idle')
  const [cityError, setCityError] = useState('')
  const [cityRetry, setCityRetry] = useState(0)
  const turnstileWidgetId = useRef(null)
  const loginRedirected = useRef(false)
  const containerRef = useRef(null)
  const turnstileSiteKey = import.meta.env?.VITE_TURNSTILE_SITE_KEY
  const turnstileEnabled = isTurnstileEnabled(turnstileSiteKey)

  useEffect(() => {
    if (!['/login', '/register', '/forgot-password', '/verify-email'].includes(path)) return undefined
    if (!turnstileEnabled) return undefined
    let active = true
    const existing = document.querySelector('script[data-turnstile]')
    const renderWidget = () => {
      if (!active || turnstileWidgetId.current !== null || !window.turnstile || !containerRef.current) return
      turnstileWidgetId.current = window.turnstile.render(containerRef.current, {
        sitekey: turnstileSiteKey,
        callback: (token) => setChallengeToken(token),
        'expired-callback': () => setChallengeToken(''),
      })
    }
    let script
    if (existing) {
      script = existing
      script.addEventListener('load', renderWidget, { once: true })
      if (window.turnstile) renderWidget()
    } else {
      script = document.createElement('script')
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js'
      script.async = true
      script.defer = true
      script.dataset.turnstile = 'true'
      script.addEventListener('load', renderWidget, { once: true })
      document.head.appendChild(script)
    }
    return () => {
      active = false
      script?.removeEventListener('load', renderWidget)
      if (turnstileWidgetId.current !== null) {
        window.turnstile?.remove(turnstileWidgetId.current)
        turnstileWidgetId.current = null
      }
      setChallengeToken('')
    }
  }, [path, turnstileEnabled, turnstileSiteKey])

  useEffect(() => {
    if (path !== '/register') return undefined
    let active = true
    api.getCities().then((items) => {
      if (!active) return
      setCities(items)
      setCityState(items.length ? 'ready' : 'empty')
    }).catch((cause) => {
      if (!active) return
      setCityError(cause.payload?.error || cause.message || 'We could not load cities.')
      setCityState('error')
    })
    return () => { active = false }
  }, [path, cityRetry])

  useEffect(() => {
    if (path !== '/login' && path !== '/account') return undefined
    if (sessionChecking) return undefined
    if (api.isAuthenticated()) {
      setAccessToken('session')
      return undefined
    }
    api.refresh().then((result) => {
      api.setAccessToken(result.accessToken)
      setAccessToken(result.accessToken)
    }).catch(() => {})
    return undefined
  }, [path, sessionChecking])

  useEffect(() => {
    const onAuthChanged = () => {
      if (!api.isAuthenticated()) setAccessToken('')
    }
    window.addEventListener('poshaak:auth-changed', onAuthChanged)
    return () => window.removeEventListener('poshaak:auth-changed', onAuthChanged)
  }, [])

  useEffect(() => {
    if (path !== '/login' || !accessToken || loginRedirected.current) return undefined
    loginRedirected.current = true
    const destination = postSignInDestination(window.location.search)
    window.history.replaceState({}, '', destination)
    window.dispatchEvent(new PopStateEvent('popstate'))
    return undefined
  }, [path, accessToken])

  useEffect(() => {
    const onPopState = () => {
      const nextPath = window.location.pathname
      if (nextPath === '/register') {
        setCityState('loading')
        setCityError('')
      }
      setPath(nextPath)
      setNotice('')
      setError('')
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    if (resendSeconds <= 0) return undefined
    const timer = window.setInterval(() => {
      setResendSeconds((remaining) => Math.max(0, remaining - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [resendSeconds])

  function navigate(next) {
    if (next === '/register') {
      setCityState('loading')
      setCityError('')
    }
    window.history.pushState({}, '', next)
    setPath(next)
    setNotice('')
    setError('')
  }

  function acceptAccessToken(token, { freshSignIn = true } = {}) {
    api.setAccessToken(token)
    setAccessToken(token)
    window.dispatchEvent(new CustomEvent('poshaak:auth-changed', { detail: { freshSignIn } }))
  }

  if (accessToken) {
    if (path !== '/account') return <main className="route-loading" role="status">Opening your account…</main>
    return (
      <Suspense fallback={<main className="auth-shell" role="status">Loading your account…</main>}>
        <AccountWorkspace onSignOut={() => {
          api.clearAccessToken()
          setAccessToken('')
          window.dispatchEvent(new Event('poshaak:auth-changed'))
          navigate('/login')
        }} />
      </Suspense>
    )
  }
  if (path === '/account') {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <h1>Account session</h1>
          <p role="status">Checking your secure session…</p>
          <p><a href="/login">Sign in</a></p>
        </section>
      </main>
    )
  }

  async function submit(event) {
    event.preventDefault()
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    setBusy(true)
    setError('')
    setNotice('')
    await submitWithTurnstile({
      enabled: turnstileEnabled && path !== '/verify-email',
      widgetId: turnstileWidgetId.current,
      turnstile: window.turnstile,
      clearToken: () => setChallengeToken(''),
      submit: async () => {
      try {
      if (path === '/login' && challengeRequired) {
        const result = await api.login(withChallengeToken(challengeCredentials, {
          enabled: turnstileEnabled,
          token: challengeToken,
          fallback: form.get('challengeToken'),
        }))
        if (result.loginAttemptId) {
          setAttemptId(result.loginAttemptId)
          setChallenge(true)
          setChallengeRequired(false)
          setNotice('Enter the code sent to your email address.')
        } else {
          setError('Complete the verification challenge and try again.')
        }
      } else if (path === '/login' && challenge) {
        const result = await api.verifyEmailCode({ email: form.get('email'), loginAttemptId: attemptId, code: form.get('code') })
        acceptAccessToken(result.accessToken, { freshSignIn: true })
        setNotice('You are signed in. Your access token is held in memory for this page.')
      } else if (path === '/login' && staffFactor) {
        const result = await api.staffLogin({ email: form.get('email'), password: form.get('password'), code: form.get('code') })
        acceptAccessToken(result.accessToken, { freshSignIn: true })
        setNotice('You are signed in. Your access token is held in memory for this page.')
      } else if (path === '/login') {
        const credentials = { email: form.get('email'), password: form.get('password') }
        const result = await api.login(credentials)
        if (result.challenge) {
          setChallengeCredentials(credentials)
          setChallengeRequired(true)
          setNotice('Complete the additional sign-in verification.')
          return
        }
        if (result.accessToken) {
          acceptAccessToken(result.accessToken, { freshSignIn: true })
        } else if (result.factor === 'email') {
          setAttemptId(result.loginAttemptId)
          setChallenge(true)
          setNotice('Enter the code sent to your email address.')
        } else if (result.factor === 'totp') {
          setStaffFactor(true)
          setNotice('Enter the current code from your authenticator app.')
        }
      } else if (path === '/register') {
        const email = form.get('email')
        await api.register(withChallengeToken(buildRegistrationPayload({
          name: form.get('name'),
          phone: form.get('phone'),
          email: form.get('email'),
          password: form.get('password'),
          cityId: form.get('cityId'),
        }), { enabled: turnstileEnabled, token: challengeToken }))
        setVerificationEmail(email)
        setVerificationEmailLocked(true)
        navigate('/verify-email')
        setNotice('Registration received. Enter the code sent to your email.')
      } else if (path === '/verify-email') {
        await api.confirmEmailVerification({ email: form.get('email'), code: form.get('code') })
        formElement.elements.code.value = ''
        setNotice('Email verified. You can now sign in.')
      } else if (path === '/forgot-password') {
        await api.requestPasswordReset(form.get('email'), turnstileEnabled ? challengeToken : undefined)
        setNotice('If the address can be verified, password reset instructions will be sent.')
      } else {
        await api.resetPassword({ token: new URLSearchParams(window.location.search).get('token') || form.get('token'), password: form.get('password') })
        setNotice('Password updated. Please sign in again.')
      }
    } catch (cause) {
      if (path === '/login') {
        const result = humanizeError(cause, 'login')
        const code = cause?.payload?.code
        const inlineValidation = code === 'invalid_credentials' || code === 'validation_failed' ||
          cause?.status === 400 || cause?.status === 422
        if (inlineValidation) {
          if (code === 'invalid_credentials') {
            setError({
              title: 'Email or password is incorrect',
              message: 'Check both fields and try again.',
            })
          } else {
            setError(result.message || result.title)
          }
        } else {
          setError('')
          toast.fromError(cause, 'login')
        }
      } else {
        setError(cause.payload?.error || 'The request could not be completed. Please try again.')
      }
    } finally {
      setBusy(false)
    }
    },
    })
  }

  async function resendVerificationCode() {
    setBusy(true)
    setError('')
    setNotice('')
    await submitWithTurnstile({
      enabled: turnstileEnabled,
      widgetId: turnstileWidgetId.current,
      turnstile: window.turnstile,
      clearToken: () => setChallengeToken(''),
      submit: async () => {
        try {
          await api.requestEmailVerification(withChallengeToken(
            { email: verificationEmail },
            { enabled: turnstileEnabled, token: challengeToken },
          ))
          setResendSeconds(60)
          setNotice('If the address can be verified, a new code will be sent.')
        } catch (cause) {
          setError(cause.payload?.error || 'The request could not be completed. Please try again.')
        } finally {
          setBusy(false)
        }
      },
    })
  }

  const labels = {
    '/login': 'Sign in',
    '/register': 'Create account',
    '/forgot-password': 'Reset your password',
    '/reset-password': 'Choose a new password',
    '/verify-email': 'Verify email',
  }
  return (
    <main className="auth-shell">
      <section className="auth-card" aria-labelledby="auth-title">
        <p className="eyebrow">Secure account access</p>
        <h1 id="auth-title">{labels[path]}</h1>
        <form onSubmit={submit}>
          {path === '/register' && <label>Name<input name="name" autoComplete="name" required maxLength="150" /></label>}
          {path === '/register' && <label>Phone<input name="phone" autoComplete="tel" required /></label>}
          {path === '/register' && <label htmlFor="registration-city">City
            <select id="registration-city" name="cityId" required disabled={cityState !== 'ready'}>
              <option value="">{cityState === 'loading' ? 'Loading cities…' : cityState === 'ready' ? 'Select your city' : 'Cities unavailable'}</option>
              {cities.map((city) => <option key={city.id} value={city.id}>{city.name}</option>)}
            </select>
          </label>}
          {path === '/register' && cityState === 'loading' && <p role="status">Loading available cities…</p>}
          {path === '/register' && (cityState === 'error' || cityState === 'empty') && <>
            <p className="auth-error" role="alert">{cityState === 'empty' ? 'No cities are available right now.' : `We could not load cities. ${cityError}`}</p>
            <button className="button button-secondary" type="button" onClick={() => {
              setCityState('loading')
              setCityRetry((value) => value + 1)
            }}>Retry loading cities</button>
          </>}
          {path === '/verify-email' ? (
            <label>Email<input name="email" type="email" autoComplete="email" required maxLength="255" readOnly={verificationEmailLocked} value={verificationEmail} onChange={(event) => setVerificationEmail(event.target.value)} /></label>
          ) : path !== '/reset-password' ? (
            <label>Email<input name="email" type="email" autoComplete="email" required maxLength="255" /></label>
          ) : null}
          {path === '/login' && !challenge && <label>Password<input name="password" type="password" autoComplete="current-password" required minLength="12" maxLength="128" /></label>}
          {path === '/login' && challengeRequired && !turnstileEnabled && <label>Verification response<input name="challengeToken" required maxLength="4096" /></label>}
          {path === '/login' && (challenge || staffFactor) && <label>{staffFactor ? 'Authenticator code' : 'Email code'}<input name="code" inputMode="numeric" autoComplete="one-time-code" required pattern="\d{6}" /></label>}
          {path === '/verify-email' && <label>Email verification code<input name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength="12" pattern="[0-9]{1,12}" /></label>}
          {path === '/reset-password' && <><label>Reset token<input name="token" required defaultValue={new URLSearchParams(window.location.search).get('token') || ''} /></label><label>New password<input name="password" type="password" autoComplete="new-password" required minLength="12" maxLength="128" /></label></>}
          {path === '/register' && <label>Password<input name="password" type="password" autoComplete="new-password" required minLength="12" maxLength="128" /></label>}
          {turnstileEnabled && ['/login', '/register', '/forgot-password', '/verify-email'].includes(path) && <div id="turnstile-widget" ref={containerRef} />}
          <button className="button button-primary" type="submit" disabled={busy || (path === '/register' && cityState !== 'ready')}>{busy ? 'Please wait…' : labels[path]}</button>
        </form>
        {path === '/verify-email' && <>
          <button className="button button-secondary" type="button" disabled={busy || resendSeconds > 0 || !verificationEmail || (turnstileEnabled && !challengeToken)} onClick={resendVerificationCode}>
            {resendSeconds > 0 ? `Send a new code (${resendSeconds}s)` : 'Send a new code'}
          </button>
          {resendSeconds > 0 && <p role="status">You can request another code in {resendSeconds} seconds.</p>}
        </>}
        {notice && <p role="status" className="auth-notice">{notice}</p>}
        {error && (
          typeof error === 'string'
            ? <p role="alert" className="auth-error">{error}</p>
            : <p role="alert" className="auth-error"><strong>{error.title}</strong><br />{error.message}</p>
        )}
        {path === '/login' && !challenge && <p><a href="/forgot-password" onClick={(event) => { event.preventDefault(); navigate('/forgot-password') }}>Forgot password?</a></p>}
        {path === '/login' && <p><a href="/verify-email" onClick={(event) => { event.preventDefault(); navigate('/verify-email') }}>Verify email</a></p>}
        {path === '/login' && <p>New to Poshaak? <a href="/register" onClick={(event) => { event.preventDefault(); navigate('/register') }}>Create an account</a></p>}
        {path === '/register' && <p>Already registered? <a href="/login" onClick={(event) => { event.preventDefault(); navigate('/login') }}>Sign in</a></p>}
        {path === '/verify-email' && <p><a href="/login" onClick={(event) => { event.preventDefault(); navigate('/login') }}>Sign in</a></p>}
      </section>
      <p className="auth-footnote">Staff accounts use an authenticator app. Protected API access is available to the current page session only.</p>
    </main>
  )
}

export default AuthScreen
