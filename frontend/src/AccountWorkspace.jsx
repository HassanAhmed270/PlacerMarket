import { useCallback, useEffect, useRef, useState } from 'react'
import { api, DEV_FAKES_BANNER } from './lib/api.js'
import { isValidAuthenticatorCode, normalizeAuthenticatorCode, payoutFailure, validatePayoutForm } from './lib/payoutForm.js'
import AuthenticatorSetup from './AuthenticatorSetup.jsx'

function AccountWorkspace({ onSignOut }) {
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [application, setApplication] = useState(null)
  const [profile, setProfile] = useState(null)
  const [payout, setPayout] = useState(null)
  const [payoutGrant, setPayoutGrant] = useState('')
  const [passwordGrant, setPasswordGrant] = useState('')
  const [busy, setBusy] = useState(false)
  const payoutSubmitting = useRef(false)
  const [payoutError, setPayoutError] = useState('')
  const [payoutFieldErrors, setPayoutFieldErrors] = useState({})
  const [payoutRateLimitUntil, setPayoutRateLimitUntil] = useState(0)
  const [payoutRateLimited, setPayoutRateLimited] = useState(false)
  const [payoutForm, setPayoutForm] = useState({
    method: 'bank',
    bankName: '',
    accountTitle: '',
    iban: '',
    walletNumber: '',
    accountHolderName: '',
    authenticatorCode: '',
  })
  const [me, setMe] = useState(null)
  const [marketingOptInBusy, setMarketingOptInBusy] = useState(false)
  const [cities, setCities] = useState([])
  const [meState, setMeState] = useState('loading')
  const [citiesState, setCitiesState] = useState('loading')
  const [cityChoice, setCityChoice] = useState('')
  const [cityError, setCityError] = useState('')
  const [cityBusy, setCityBusy] = useState(false)
  const [cityRetry, setCityRetry] = useState(0)

  const refreshSeller = useCallback(async () => {
    const results = await Promise.allSettled([api.getSellerApplication(), api.getSellerProfile(), api.getPayout()])
    if (results[0].status === 'fulfilled') setApplication(results[0].value)
    if (results[1].status === 'fulfilled') setProfile(results[1].value)
    if (results[2].status === 'fulfilled') setPayout(results[2].value)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(refreshSeller, 0)
    return () => window.clearTimeout(timer)
  }, [refreshSeller])

  useEffect(() => {
    const targetId = window.location.hash.slice(1)
    if (['your-city', 'seller-application', 'password', 'authenticator-title', 'payout-title'].includes(targetId)) {
      document.getElementById(targetId)?.scrollIntoView()
    }
  }, [])

  useEffect(() => {
    if (!payoutRateLimitUntil) return undefined
    const timer = window.setTimeout(() => {
      setPayoutRateLimitUntil(0)
      setPayoutRateLimited(false)
      setPayoutError((current) => current.startsWith('Too many attempts.') ? '' : current)
    }, Math.max(0, payoutRateLimitUntil - Date.now()))
    return () => window.clearTimeout(timer)
  }, [payoutRateLimitUntil])

  useEffect(() => {
    let active = true
    Promise.allSettled([api.getMe(), api.getCities()]).then(([meResult, citiesResult]) => {
      if (!active) return
      if (meResult.status === 'fulfilled') {
        setMe(meResult.value)
        setMeState('ready')
      } else {
        setMeState('error')
        setCityError(meResult.reason.payload?.error || meResult.reason.message || 'We could not load your account.')
      }
      if (citiesResult.status === 'fulfilled') {
        setCities(citiesResult.value)
        setCitiesState(citiesResult.value.length ? 'ready' : 'empty')
        setCityChoice(citiesResult.value.some((city) => city.id === meResult.value?.cityId) ? meResult.value.cityId : '')
      } else {
        setCitiesState('error')
        if (meResult.status === 'fulfilled') {
          setCityError(citiesResult.reason.payload?.error || citiesResult.reason.message || 'We could not load cities.')
        }
      }
    })
    return () => { active = false }
  }, [cityRetry])

  async function perform(action) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
    } catch (cause) {
      setError(cause.payload?.error || cause.message || 'The request could not be completed.')
    } finally { setBusy(false) }
  }

  async function changeCity(event) {
    event.preventDefault()
    const cityId = new FormData(event.currentTarget).get('cityId')
    setCityBusy(true)
    setCityError('')
    try {
      const result = await api.setCity(cityId)
      setMe((current) => ({ ...current, ...result }))
      setCityChoice(result.cityId)
      setMessage('Your city has been updated.')
      window.dispatchEvent(new Event('poshaak:auth-changed'))
    } catch (cause) {
      setCityError(cause.payload?.error || cause.message || 'We could not update your city.')
    } finally {
      setCityBusy(false)
    }
  }

  async function changeMarketingPreference(event) {
    const marketingOptIn = event.currentTarget.checked
    setMarketingOptInBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await api.setMarketingOptIn(marketingOptIn)
      setMe((current) => ({ ...current, ...result }))
      setMessage('Your offers and news preference has been updated.')
    } catch (cause) {
      setError(cause.payload?.error || cause.message || 'We could not update this preference.')
    } finally {
      setMarketingOptInBusy(false)
    }
  }

  function retryCityData() {
    setCityError('')
    setMeState('loading')
    setCitiesState('loading')
    setCityRetry((value) => value + 1)
  }

  function updatePayoutField(field, value) {
    setPayoutForm((current) => ({ ...current, [field]: value }))
    setPayoutFieldErrors((current) => {
      if (!current[field]) return current
      const next = { ...current }
      delete next[field]
      return next
    })
    setPayoutError((current) => current.startsWith('Too many attempts.') ? current : '')
  }

  async function savePayout(event) {
    event.preventDefault()
    if (payoutSubmitting.current || busy || payoutRateLimited || Date.now() < payoutRateLimitUntil) return

    const validation = validatePayoutForm(payoutForm)
    if (!validation.valid) {
      setPayoutForm((current) => ({ ...current, authenticatorCode: '' }))
      setPayoutFieldErrors(validation.errors)
      setPayoutError('')
      return
    }

    payoutSubmitting.current = true
    setBusy(true)
    setError('')
    setMessage('')
    setPayoutError('')
    setPayoutFieldErrors({})
    let phase = 'step-up'
    try {
      const code = normalizeAuthenticatorCode(payoutForm.authenticatorCode)
      const { grant: stepUpGrant } = await api.createStepUpGrant('payout.update', code)
      setPayoutGrant(stepUpGrant)
      phase = 'save'
      const result = await api.updatePayout({ ...validation.input, stepUpGrant })
      setPayout(result)
      setMessage(`Payout details saved. Only the last four digits (${result.last4}) are shown.`)
      setPayoutFieldErrors({})
      setPayoutError('')
      setPayoutForm((current) => ({
        ...current,
        iban: '',
        walletNumber: '',
        authenticatorCode: '',
      }))
      await refreshSeller()
    } catch (cause) {
      const failure = payoutFailure(cause, phase)
      setPayoutError(failure.message)
      if (failure.fields.length) {
        setPayoutFieldErrors(Object.fromEntries(failure.fields.map((field) => [field, failure.message])))
      }
      if (failure.retryAt) {
        setPayoutRateLimitUntil(failure.retryAt)
        setPayoutRateLimited(failure.retryAt > Date.now())
      }
    } finally {
      setPayoutGrant('')
      setPayoutForm((current) => ({ ...current, authenticatorCode: '' }))
      payoutSubmitting.current = false
      setBusy(false)
    }
  }

  async function authorizePasswordChange(event) {
    event.preventDefault()
    const code = normalizeAuthenticatorCode(new FormData(event.currentTarget).get('passwordStepUpCode'))
    if (!isValidAuthenticatorCode(code)) {
      setError('Enter a six-digit authenticator code or a 24-character recovery code.')
      return
    }
    await perform(async () => {
      const result = await api.createStepUpGrant('password.change', code)
      setPasswordGrant(result.grant)
      setMessage('Password change authorized. Submit the new password before the grant expires.')
    })
  }

  async function changePassword(event) {
    event.preventDefault()
    const formElement = event.currentTarget
    const form = new FormData(event.currentTarget)
    if (form.get('newPassword') !== form.get('confirmPassword')) {
      setError('The new passwords do not match.')
      return
    }
    await perform(async () => {
      await api.updatePassword({
        currentPassword: form.get('currentPassword'),
        newPassword: form.get('newPassword'),
        stepUpGrant: passwordGrant,
      })
      setPasswordGrant('')
      formElement.reset()
      setMessage('Password updated.')
    })
  }

  return (
    <main className="account-shell">
      <div className="account-title">
        <div><p className="eyebrow">Secure account workspace</p><h1>Your account</h1></div>
        <button className="text-button" type="button" onClick={onSignOut}>Close workspace</button>
      </div>
      {DEV_FAKES_BANNER && <p className="auth-mock-banner" role="status">Development only: DEV_FAKES is enabled. Provider actions may be simulated.</p>}
      {message && <p className="auth-notice" role="status">{message}</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
      {error.toLowerCase().includes('sign in again to set up your authenticator') && <button className="button button-secondary" type="button" onClick={onSignOut}>Sign in again</button>}

      <section className="workspace-card" aria-labelledby="marketing-preference-title">
        <p className="eyebrow">Messages from Poshaak</p><h2 id="marketing-preference-title">Offers and news</h2>
        {meState === 'loading' && <p role="status">Loading your preference…</p>}
        {meState === 'ready' && <label>
          <input
            type="checkbox"
            checked={Boolean(me.marketingOptIn)}
            onChange={changeMarketingPreference}
            disabled={marketingOptInBusy}
          />
          Offers and news from Poshaak
        </label>}
      </section>

      <section id="your-city" className="workspace-card" aria-labelledby="your-city-title">
        <p className="eyebrow">Account location</p><h2 id="your-city-title">Your city</h2>
        {meState === 'loading' && <p role="status">Loading your city…</p>}
        {meState === 'ready' && <p>Current city: <strong>{me.cityName || 'Not selected'}</strong></p>}
        {(meState === 'error' || citiesState === 'error' || citiesState === 'empty') && <>
          <p className="auth-error" role="alert">{cityError || (citiesState === 'empty' ? 'No cities are available right now.' : 'We could not load your city details.')}</p>
          <button className="button button-secondary" type="button" onClick={retryCityData}>Retry loading city details</button>
        </>}
        {meState === 'ready' && citiesState === 'ready' && <form onSubmit={changeCity}>
          <label htmlFor="account-city">Select your city
            <select id="account-city" name="cityId" value={cityChoice} onChange={(event) => setCityChoice(event.target.value)} required>
              <option value="">Select your city</option>
              {cities.map((city) => <option key={city.id} value={city.id}>{city.name}</option>)}
            </select>
          </label>
          <button className="button button-primary" type="submit" disabled={cityBusy || !cityChoice || cityChoice === me.cityId}>
            {cityBusy ? 'Saving…' : me.cityId ? 'Change city' : 'Select your city'}
          </button>
        </form>}
        {cityError && meState === 'ready' && citiesState === 'ready' && <p className="auth-error" role="alert">{cityError}</p>}
      </section>

      <section id="seller-application" className="workspace-card" aria-labelledby="application-title">
        <p className="eyebrow">Seller onboarding</p><h2 id="application-title">Seller application</h2>
        {application ? <p>Current status: <strong>{application.status}</strong>{application.rejection_reason ? ` — ${application.rejection_reason}` : ''}</p> : <p>Submit your reason for selling and what you plan to offer. Your name, phone, and city come from your profile.</p>}
        {(!application || application.status === 'rejected') && <form onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          perform(async () => { setApplication(await api.submitSellerApplication({ reasonForSelling: form.get('reasonForSelling'), whatWillSell: form.get('whatWillSell') })); setMessage('Seller application submitted.') })
        }}>
          <label>Why do you want to sell?<textarea name="reasonForSelling" required minLength="2" maxLength="2000" /></label>
          <label>What will you sell?<textarea name="whatWillSell" required minLength="2" maxLength="2000" /></label>
          <button className="button button-primary" disabled={busy}>Submit application</button>
        </form>}
        {profile && <p className="account-meta">Seller profile · {profile.is_approved ? 'Approved' : 'Not approved'} · Identity {profile.id_verified ? 'verified' : 'not yet verified'}</p>}
      </section>

      <AuthenticatorSetup onMessage={setMessage} onError={setError} />

      <section className="workspace-card" aria-labelledby="payout-title">
        <p className="eyebrow">Seller payout</p><h2 id="payout-title">Payout details</h2>
        <p>{payout?.configured ? `${payout.method} ending in ${payout.last4}` : payout?.needsUpdate ? 'Existing payout details need updating.' : 'No payout details saved.'}</p>
        <form className="payout-form" onSubmit={savePayout}>
          <fieldset className="payout-form-fields" disabled={busy}>
          <label>Method<select name="method" value={payoutForm.method} onChange={(event) => updatePayoutField('method', event.target.value)} aria-invalid={Boolean(payoutFieldErrors.method)} aria-describedby={payoutFieldErrors.method ? 'payout-method-error' : undefined}><option value="bank">Bank account</option><option value="easypaisa">Easypaisa</option><option value="jazzcash">JazzCash</option></select>{payoutFieldErrors.method && <span id="payout-method-error" className="payout-field-error">{payoutFieldErrors.method}</span>}</label>
          <p className="form-hint">Bank: enter bank name, account title, and Pakistani IBAN. Wallet methods: enter the account holder and Pakistan mobile number.</p>
          {payoutForm.method === 'bank' ? <>
            <label>Bank name<input name="bankName" maxLength="120" value={payoutForm.bankName} onChange={(event) => updatePayoutField('bankName', event.target.value)} aria-invalid={Boolean(payoutFieldErrors.bankName)} aria-describedby={payoutFieldErrors.bankName ? 'payout-bank-name-error' : undefined} />{payoutFieldErrors.bankName && <span id="payout-bank-name-error" className="payout-field-error">{payoutFieldErrors.bankName}</span>}</label>
            <label>Account title<input name="accountTitle" maxLength="120" value={payoutForm.accountTitle} onChange={(event) => updatePayoutField('accountTitle', event.target.value)} aria-invalid={Boolean(payoutFieldErrors.accountTitle)} aria-describedby={payoutFieldErrors.accountTitle ? 'payout-account-title-error' : undefined} />{payoutFieldErrors.accountTitle && <span id="payout-account-title-error" className="payout-field-error">{payoutFieldErrors.accountTitle}</span>}</label>
            <label>Pakistani IBAN<input name="iban" autoComplete="off" maxLength="34" value={payoutForm.iban} onChange={(event) => updatePayoutField('iban', event.target.value)} aria-invalid={Boolean(payoutFieldErrors.iban)} aria-describedby={payoutFieldErrors.iban ? 'payout-iban-error' : undefined} />{payoutFieldErrors.iban && <span id="payout-iban-error" className="payout-field-error">{payoutFieldErrors.iban}</span>}</label>
          </> : <>
            <label>Wallet number<input name="walletNumber" autoComplete="off" maxLength="16" value={payoutForm.walletNumber} onChange={(event) => updatePayoutField('walletNumber', event.target.value)} aria-invalid={Boolean(payoutFieldErrors.walletNumber)} aria-describedby={payoutFieldErrors.walletNumber ? 'payout-wallet-number-error' : undefined} />{payoutFieldErrors.walletNumber && <span id="payout-wallet-number-error" className="payout-field-error">{payoutFieldErrors.walletNumber}</span>}</label>
            <label>Wallet account-holder name<input name="accountHolderName" maxLength="120" value={payoutForm.accountHolderName} onChange={(event) => updatePayoutField('accountHolderName', event.target.value)} aria-invalid={Boolean(payoutFieldErrors.accountHolderName)} aria-describedby={payoutFieldErrors.accountHolderName ? 'payout-account-holder-error' : undefined} />{payoutFieldErrors.accountHolderName && <span id="payout-account-holder-error" className="payout-field-error">{payoutFieldErrors.accountHolderName}</span>}</label>
          </>}
          <label>Authenticator code or recovery code<input name="authenticatorCode" autoComplete="one-time-code" maxLength="29" value={payoutForm.authenticatorCode} onChange={(event) => updatePayoutField('authenticatorCode', event.target.value)} aria-invalid={Boolean(payoutFieldErrors.authenticatorCode)} aria-describedby={payoutFieldErrors.authenticatorCode ? 'payout-authenticator-code-error' : undefined} />{payoutFieldErrors.authenticatorCode && <span id="payout-authenticator-code-error" className="payout-field-error">{payoutFieldErrors.authenticatorCode}</span>}<span className="form-hint">Use a recovery code only if you cannot open your authenticator app. Each recovery code works once.</span></label>
          </fieldset>
          {payoutError && <p className="auth-error payout-form-error" role="alert">{payoutError}</p>}
          <button className="button button-primary" type="submit" disabled={busy || Boolean(payoutGrant) || payoutRateLimited}>Save payout details</button>
        </form>
      </section>

      <section id="password" className="workspace-card" aria-labelledby="password-title">
        <p className="eyebrow">Account security</p><h2 id="password-title">Change password</h2>
        <p>Confirm with your authenticator before changing your password.</p>
        {!passwordGrant && <form className="compact-form" onSubmit={authorizePasswordChange}>
          <label>Authenticator code or recovery code<input name="passwordStepUpCode" autoComplete="one-time-code" maxLength="29" pattern="[0-9]{6}|[A-Fa-f0-9\s-]{24,29}" required /><span className="form-hint">Use a recovery code only if you cannot open your authenticator app. Each recovery code works once.</span></label>
          <button className="button button-secondary" disabled={busy}>Authorize password change</button>
        </form>}
        <form className="compact-form" onSubmit={changePassword}>
          <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" minLength="12" maxLength="128" required /></label>
          <label>New password<input name="newPassword" type="password" autoComplete="new-password" minLength="12" maxLength="128" required /></label>
          <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" minLength="12" maxLength="128" required /></label>
          <button className="button button-primary" disabled={busy || !passwordGrant}>Change password</button>
        </form>
      </section>
    </main>
  )
}

export default AccountWorkspace
