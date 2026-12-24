import { useEffect, useState } from 'react'
import { api } from './lib/api.js'
import { buildRecoveryCodesFile, formatRecoveryCode, groupSecret } from './lib/recoveryCodes.js'

function AuthenticatorSetup({ onConfirmed, onSaved, onMessage, onError }) {
  const [setup, setSetup] = useState(null)
  const [backupCodes, setBackupCodes] = useState([])
  const [qrResult, setQrResult] = useState(null)
  const [keyCopyStatus, setKeyCopyStatus] = useState('')
  const [codesActionStatus, setCodesActionStatus] = useState('')
  const [codesSaved, setCodesSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    if (!setup?.otpauthUri) return undefined

    async function generateQrCode() {
      try {
        const QRCode = await import('qrcode')
        const dataUrl = await QRCode.default.toDataURL(setup.otpauthUri, {
          width: 220,
          margin: 4,
          color: { dark: '#000000', light: '#ffffff' },
        })
        if (active) setQrResult({ uri: setup.otpauthUri, dataUrl, error: false })
      } catch {
        if (active) setQrResult({ uri: setup.otpauthUri, dataUrl: '', error: true })
      }
    }

    generateQrCode()
    return () => { active = false }
  }, [setup])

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

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(setup.secret)
      setKeyCopyStatus('Copied')
    } catch {
      setKeyCopyStatus('Could not copy the key. Please select and copy it manually.')
    }
  }

  async function copyAllCodes() {
    try {
      await navigator.clipboard.writeText(backupCodes.join('\n'))
      setCodesSaved(true)
      setCodesActionStatus('Copied')
    } catch {
      setCodesActionStatus('Could not copy the codes. Please select and copy them manually.')
    }
  }

  function downloadCodes() {
    let objectUrl = ''
    let link
    try {
      const file = buildRecoveryCodesFile(backupCodes, new Date())
      const blob = new Blob([file], { type: 'text/plain;charset=utf-8' })
      objectUrl = URL.createObjectURL(blob)
      link = document.createElement('a')
      link.href = objectUrl
      link.download = 'poshaak-recovery-codes.txt'
      document.body.appendChild(link)
      link.click()
      setCodesSaved(true)
      setCodesActionStatus('Download started.')
    } catch {
      setCodesActionStatus('Could not download the codes. Please use Copy all instead.')
    } finally {
      link?.remove()
      if (objectUrl) window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
    }
  }

  return (
    <section className="workspace-card" aria-labelledby="authenticator-title">
      <p className="eyebrow">Account security</p><h2 id="authenticator-title">Authenticator setup</h2>
      {error && <p className="auth-error" role="alert">{error}</p>}
      {!setup && backupCodes.length === 0 && <button className="button button-secondary" disabled={busy} onClick={() => perform(async () => {
        const enrollment = await api.beginAuthenticatorEnrollment()
        setSetup(enrollment)
        setQrResult({ uri: enrollment.otpauthUri, dataUrl: '', error: false })
        setKeyCopyStatus('')
        onMessage?.('Add this secret to your authenticator app, then confirm a current code.')
      })}>Start authenticator setup</button>}
      {setup && <div className="secret-panel">
        <ol className="authenticator-setup-steps">
          <li>
            <p>Scan this QR code with Google Authenticator, Microsoft Authenticator, Authy or a similar app.</p>
            {qrResult?.uri === setup.otpauthUri && qrResult.dataUrl
              ? <img className="authenticator-qr" src={qrResult.dataUrl} width="220" height="220" role="img" aria-label="QR code for your authenticator app" />
              : qrResult?.uri === setup.otpauthUri && qrResult.error
                ? <p role="status">QR code could not be generated. Use the manual key below.</p>
                : <p role="status">Preparing QR code…</p>}
          </li>
          <li>
            <p>Can&apos;t scan? Enter this key manually:</p>
            <div className="authenticator-manual-key"><code>{groupSecret(setup.secret)}</code><button className="button button-secondary" type="button" onClick={copyKey}>Copy key</button></div>
            {keyCopyStatus && <p role="status">{keyCopyStatus}</p>}
            <details>
              <summary>Advanced: setup link</summary>
              <code className="break-anywhere">{setup.otpauthUri}</code>
            </details>
          </li>
          <li>
            <p>Enter the current code from your authenticator app to confirm setup.</p>
            <form onSubmit={(event) => {
              event.preventDefault()
              const code = new FormData(event.currentTarget).get('enrollmentCode')
              perform(async () => {
                const result = await api.confirmAuthenticatorEnrollment(code)
                setBackupCodes(result.backupCodes)
                setCodesSaved(false)
                setCodesActionStatus('')
                setSetup(null)
                setQrResult(null)
                onConfirmed?.(result)
                onMessage?.('Authenticator enabled. Save your recovery codes now; they are shown only once.')
              })
            }}>
              <label>Current six-digit code<input name="enrollmentCode" inputMode="numeric" pattern="\d{6}" required /></label><button className="button button-primary" disabled={busy}>Confirm authenticator</button>
            </form>
          </li>
        </ol>
      </div>}
      {backupCodes.length > 0 && <div className="backup-codes">
        <p>These 10 recovery codes let you in if you lose your phone or your authenticator app. Each code works once. They are shown only now.</p>
        <ul>{backupCodes.map((code) => <li key={code}><code>{formatRecoveryCode(code)}</code></li>)}</ul>
        <div className="recovery-code-actions">
          <button className="button button-secondary" type="button" onClick={downloadCodes}>Download as .txt</button>
          <button className="button button-secondary" type="button" onClick={copyAllCodes}>Copy all</button>
        </div>
        {codesActionStatus && <p role="status">{codesActionStatus}</p>}
        <button className="text-button" type="button" disabled={!codesSaved || busy} onClick={saveCodes}>I have saved these codes</button>
      </div>}
    </section>
  )
}

export default AuthenticatorSetup
