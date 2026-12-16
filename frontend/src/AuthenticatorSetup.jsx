import { useState } from 'react'
import { api } from './lib/api.js'

function AuthenticatorSetup({ onConfirmed, onSaved, onMessage, onError }) {
  const [setup, setSetup] = useState(null)
  const [backupCodes, setBackupCodes] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function perform(action) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      const message = cause.payload?.error || cause.message || 'The request could not be completed.'
      setError(message)
      onError?.(message)
    } finally {
      setBusy(false)
    }
  }

  async function saveCodes() {
    if (onSaved) {
      await perform(async () => {
        await onSaved()
        setBackupCodes([])
      })
    } else {
      setBackupCodes([])
    }
  }

  return (
    <section className="workspace-card" aria-labelledby="authenticator-title">
      <p className="eyebrow">Account security</p><h2 id="authenticator-title">Authenticator setup</h2>
      {error && <p className="auth-error" role="alert">{error}</p>}
      {!setup && backupCodes.length === 0 && <button className="button button-secondary" disabled={busy} onClick={() => perform(async () => {
        setSetup(await api.beginAuthenticatorEnrollment())
        onMessage?.('Add this secret to your authenticator app, then confirm a current code.')
      })}>Start authenticator setup</button>}
      {setup && <div className="secret-panel"><p>Enter this secret into your authenticator app. QR setup is planned for a later phase.</p><code>{setup.secret}</code><p className="break-anywhere">{setup.otpauthUri}</p>
        <form onSubmit={(event) => {
          event.preventDefault()
          const code = new FormData(event.currentTarget).get('enrollmentCode')
          perform(async () => {
            const result = await api.confirmAuthenticatorEnrollment(code)
            setBackupCodes(result.backupCodes)
            setSetup(null)
            onConfirmed?.(result)
            onMessage?.('Authenticator enabled. Save your recovery codes now; they are shown only once.')
          })
        }}>
          <label>Current six-digit code<input name="enrollmentCode" inputMode="numeric" pattern="\d{6}" required /></label><button className="button button-primary" disabled={busy}>Confirm authenticator</button>
        </form>
      </div>}
      {backupCodes.length > 0 && <div className="backup-codes"><p>Store these ten single-use recovery codes securely. They will disappear when you leave this page.</p><ul>{backupCodes.map((code) => <li key={code}><code>{code}</code></li>)}</ul><button className="text-button" type="button" onClick={saveCodes}>I have saved these codes</button></div>}
    </section>
  )
}

export default AuthenticatorSetup
