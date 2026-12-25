import { useEffect, useRef, useState } from 'react'
import { api } from './lib/api.js'
import { AdminContactDisclosure } from './AdminLayout.jsx'
import {
  adminErrorMessage,
  formatAdminDate,
} from './lib/admin.js'
import {
  canApprove,
  canMarkFailed,
  canMarkPaid,
  canRetry,
  formatPkr,
  payoutMaskedLabel,
  payoutMethodLabel,
  payoutStatusLabel,
  validateFailedForm,
  validatePaidForm,
  validatePayoutProofFile,
} from './lib/payouts.js'
import { blobToDataUrl } from './lib/imageData.js'
import { pakistanToday } from './lib/pakistanTime.js'


function fieldValue(value) {
  return value === null || value === undefined || value === '' ? '—' : value
}

export function AdminSellerPayoutReveal({ sellerId, orderId, summary, canReveal = false }) {
  const [details, setDetails] = useState(null)
  const [authenticatorCode, setAuthenticatorCode] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const hideTimer = useRef(null)
  const visibleDetails = details?.sellerId === sellerId && details?.orderId === orderId
    ? details
    : null

  useEffect(() => {
    return () => window.clearTimeout(hideTimer.current)
  }, [])

  async function reveal(event) {
    event.preventDefault()
    if (!canReveal || !sellerId || !orderId || pending) return
    if (!authenticatorCode.trim()) {
      setError('Enter your authenticator code to reveal payout details.')
      return
    }
    setPending(true)
    setError('')
    setNotice('')
    try {
      const grant = await api.createStepUpGrant('payout.reveal', authenticatorCode)
      const result = await api.revealAdminSellerPayoutDetails({
        sellerId,
        orderId,
        stepUpGrant: grant.grant,
      })
      setDetails(result)
      setAuthenticatorCode('')
      window.clearTimeout(hideTimer.current)
      hideTimer.current = window.setTimeout(() => setDetails(null), 60_000)
    } catch (cause) {
      setError(adminErrorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  async function copyValue(value) {
    try {
      await navigator.clipboard.writeText(value)
      setNotice('Copied to clipboard.')
      setError('')
    } catch {
      setError('Could not copy the payout detail. Select and copy it manually.')
    }
  }

  const fields = visibleDetails
    ? [
        ['Method', payoutMethodLabel(visibleDetails.method)],
        ['Account title', visibleDetails.accountTitle],
        ...(visibleDetails.method === 'bank' ? [['Bank name', visibleDetails.bankName]] : []),
        [
          visibleDetails.method === 'bank'
            ? visibleDetails.accountType === 'IBAN' ? 'IBAN' : 'Bank account number'
            : 'Wallet number',
          visibleDetails.accountValue,
        ],
      ]
    : []

  return (
    <div className="admin-payout-reveal">
      <h3>Seller payout details</h3>
      <p>{payoutMaskedLabel(summary)}</p>
      {canReveal && !visibleDetails && (
        <form className="admin-form" onSubmit={reveal}>
          <label>Authenticator code
            <input
              value={authenticatorCode}
              onChange={(event) => setAuthenticatorCode(event.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
          </label>
          <button className="admin-button" type="submit" disabled={pending}>
            {pending ? 'Revealing…' : 'Reveal details'}
          </button>
        </form>
      )}
      {visibleDetails && (
        <>
          <p className="admin-payout-reveal-note">Use these details to send the money, then record the reference below.</p>
          <dl className="admin-payout-revealed-fields">
            {fields.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd><span>{value}</span><button className="admin-button" type="button" onClick={() => copyValue(value)}>Copy</button></dd>
              </div>
            ))}
          </dl>
          <button className="admin-button" type="button" onClick={() => setDetails(null)}>Hide details</button>
        </>
      )}
      {error && <p className="admin-error" role="alert">{error}</p>}
      {notice && <p className="admin-notice" role="status">{notice}</p>}
    </div>
  )
}

export default function AdminSellerPayoutDetail({ payoutId, currentAdminId }) {
  const [payout, setPayout] = useState(null)
  const [paidForm, setPaidForm] = useState({
    method: 'bank',
    transferReference: '',
    paidOn: pakistanToday(),
    note: '',
  })
  const [failureReason, setFailureReason] = useState('')
  const [codes, setCodes] = useState({ approve: '', paid: '', failed: '', retry: '' })
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reload, setReload] = useState(0)
  const [proofSelection, setProofSelection] = useState(null)
  const [proofRetry, setProofRetry] = useState(null)
  const proofReadSequence = useRef(0)
  const proofFile = proofSelection?.payoutId === payoutId ? proofSelection.file : null
  const proofPreviewUrl = proofSelection?.payoutId === payoutId ? proofSelection.previewUrl : ''
  const activeProofRetry = proofRetry?.payoutId === payoutId ? proofRetry : null

  useEffect(() => {
    let active = true
    api.getAdminSellerPayout(payoutId).then((result) => {
      if (active) setPayout(result)
    }).catch((cause) => {
      if (active) setError(adminErrorMessage(cause))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [payoutId, reload])

  function updatePaidForm(name, value) {
    setPaidForm((current) => ({ ...current, [name]: value }))
  }

  async function chooseProofFile(event) {
    const file = event.currentTarget.files?.[0] || null
    const sequence = ++proofReadSequence.current
    if (!file) {
      setProofSelection(null)
      return
    }
    const validation = validatePayoutProofFile(file)
    if (validation) {
      setError(validation)
      setProofSelection(null)
      event.currentTarget.value = ''
      return
    }
    setError('')
    setProofSelection({ payoutId, file, previewUrl: '' })
    setProofRetry(null)
    try {
      const previewUrl = await blobToDataUrl(file)
      if (sequence === proofReadSequence.current) {
        setProofSelection({ payoutId, file, previewUrl })
      }
    } catch (cause) {
      if (sequence === proofReadSequence.current) {
        setProofSelection(null)
        setError(cause.message || 'The image preview could not be read.')
      }
    }
  }

  function clearProofSelection() {
    proofReadSequence.current += 1
    setProofSelection(null)
  }

  async function performAction({ name, action, successMessage, request }) {
    const code = codes[name]
    if (!code.trim()) {
      setError('Enter your authenticator code to continue.')
      return
    }
    setPending(name)
    setError('')
    setNotice('')
    try {
      const stepUp = await api.createStepUpGrant(action, code)
      const result = await request(stepUp.grant)
      setNotice(typeof successMessage === 'function' ? successMessage(result) : successMessage)
      setLoading(true)
      setReload((current) => current + 1)
    } catch (cause) {
      setError(adminErrorMessage(cause))
    } finally {
      setCodes((current) => ({ ...current, [name]: '' }))
      setPending('')
    }
  }

  function submitPaid(event) {
    event.preventDefault()
    const validation = validatePaidForm({ ...paidForm, today: pakistanToday() })
    if (validation) {
      setError(validation)
      return
    }
    performAction({
      name: 'paid',
      action: 'payout.record',
      successMessage: (result) => result?.proofUploadFailed
        ? 'Payment recorded. Proof upload failed - retry'
        : 'Payout marked paid.',
      request: async (stepUpGrant) => {
        await api.markAdminSellerPayoutPaid(payoutId, {
          method: paidForm.method,
          transferReference: paidForm.transferReference.trim(),
          paidOn: paidForm.paidOn,
          note: paidForm.note.trim() || undefined,
          stepUpGrant,
        })
        if (!proofFile) return null
        try {
          await api.uploadAdminSellerPayoutProof(payoutId, proofFile)
          clearProofSelection()
          setProofRetry(null)
          return null
        } catch (cause) {
          setProofRetry({ payoutId, file: proofFile })
          setError(adminErrorMessage(cause))
          return { proofUploadFailed: true }
        }
      },
    })
  }

  async function retryProofUpload() {
    if (!activeProofRetry || pending) return
    setPending('proof')
    setError('')
    setNotice('')
    try {
      await api.uploadAdminSellerPayoutProof(activeProofRetry.payoutId, activeProofRetry.file)
      setProofRetry(null)
      clearProofSelection()
      setNotice('Transfer proof uploaded.')
      setLoading(true)
      setReload((current) => current + 1)
    } catch (cause) {
      setError(adminErrorMessage(cause))
      setNotice('Payment recorded. Proof upload failed - retry')
    } finally {
      setPending('')
    }
  }

  async function submitProofLater(event) {
    event.preventDefault()
    if (!payout.canUploadProof || !proofFile || pending) return
    setPending('proof')
    setError('')
    setNotice('')
    try {
      await api.uploadAdminSellerPayoutProof(payoutId, proofFile)
      clearProofSelection()
      setNotice('Transfer proof uploaded.')
      setLoading(true)
      setReload((current) => current + 1)
    } catch (cause) {
      setError(adminErrorMessage(cause))
    } finally {
      setPending('')
    }
  }

  function submitFailed(event) {
    event.preventDefault()
    const validation = validateFailedForm({ reason: failureReason })
    if (validation) {
      setError(validation)
      return
    }
    performAction({
      name: 'failed',
      action: 'payout.record',
      successMessage: 'Payout marked failed.',
      request: (stepUpGrant) => api.markAdminSellerPayoutFailed(payoutId, {
        reason: failureReason.trim(),
        stepUpGrant,
      }),
    })
  }

  if (loading) return <p className="admin-loading" role="status">Loading seller payout…</p>
  if (!payout) {
    return (
      <section>
        <p><a href="/admin/seller-payouts">Back to seller payouts</a></p>
        <p className="admin-error" role="alert">{error || 'Seller payout unavailable.'}</p>
        <button className="admin-button" type="button" onClick={() => {
          setLoading(true)
          setError('')
          setReload((current) => current + 1)
        }}>Retry</button>
      </section>
    )
  }

  const approvalAllowed = canApprove({ payout, currentAdminId })
  const paymentAllowed = canMarkPaid({ payout })
  const failureAllowed = canMarkFailed({ payout })
  const retryAllowed = canRetry({ payout })

  return (
    <section>
      <p className="admin-eyebrow">Payments</p>
      <p><a href="/admin/seller-payouts">← Seller payouts</a></p>
      <h1>Seller payout detail</h1>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {notice && <p className="admin-notice" role="status">{notice}</p>}
      <article className="admin-card admin-payout-detail">
        <dl className="admin-data-grid">
          <div><dt>Payout ID</dt><dd>{payout.id}</dd></div>
          <div><dt>Order</dt><dd><a href={`/admin/orders/${encodeURIComponent(payout.orderId)}`}>{payout.orderId}</a></dd></div>
          <div><dt>Seller ID</dt><dd>{payout.sellerId}</dd></div>
          <div><dt>Attempt</dt><dd>{fieldValue(payout.attempt)}</dd></div>
          <div><dt>Status</dt><dd>{payoutStatusLabel(payout.status)}</dd></div>
          <div><dt>Amount</dt><dd>{formatPkr(payout.amount)}</dd></div>
          <div><dt>Currency</dt><dd>{fieldValue(payout.currency)}</dd></div>
          <div><dt>Initiated by</dt><dd>{fieldValue(payout.initiatedBy)}</dd></div>
          <div><dt>Initiated at</dt><dd>{formatAdminDate(payout.initiatedAt)}</dd></div>
          <div><dt>Payment method</dt><dd>{fieldValue(payout.method)}</dd></div>
          <div><dt>Transfer reference</dt><dd>{fieldValue(payout.transferReference)}</dd></div>
          <div><dt>Paid on</dt><dd>{fieldValue(payout.paidOn)}</dd></div>
          <div><dt>Paid by</dt><dd>{fieldValue(payout.paidBy)}</dd></div>
          <div><dt>Paid at</dt><dd>{formatAdminDate(payout.paidAt)}</dd></div>
          <div><dt>Approved by</dt><dd>{fieldValue(payout.approvedBy)}</dd></div>
          <div><dt>Approved at</dt><dd>{formatAdminDate(payout.approvedAt)}</dd></div>
          <div><dt>Failure reason</dt><dd>{fieldValue(payout.failureReason)}</dd></div>
          <div><dt>Failed by</dt><dd>{fieldValue(payout.failedBy)}</dd></div>
          <div><dt>Failed at</dt><dd>{formatAdminDate(payout.failedAt)}</dd></div>
          <div><dt>Requires approval</dt><dd>{payout.requiresApproval ? 'Yes' : 'No'}</dd></div>
        </dl>
      </article>
      <article className="admin-card admin-payout-detail">
        <h2>Order parties</h2>
        <dl className="admin-data-grid">
          <div><dt>Buyer</dt><dd><AdminContactDisclosure
            userId={payout.parties?.buyer?.id}
            displayName={payout.parties?.buyer?.displayName}
            emailMasked={payout.parties?.buyer?.emailMasked}
            phoneMasked={payout.parties?.buyer?.phoneMasked}
            context={{ payoutId }}
          /></dd></div>
          <div><dt>Seller</dt><dd><AdminContactDisclosure
            userId={payout.parties?.seller?.id}
            displayName={payout.parties?.seller?.displayName}
            emailMasked={payout.parties?.seller?.emailMasked}
            phoneMasked={payout.parties?.seller?.phoneMasked}
            context={{ payoutId }}
          /></dd></div>
        </dl>
      </article>
      <article className="admin-card admin-payout-detail">
        <AdminSellerPayoutReveal
          key={`${payout.sellerId}:${payout.orderId}`}
          sellerId={payout.sellerId}
          orderId={payout.orderId}
          summary={payout.sellerPayoutDetails}
          canReveal={payout.canRevealDetails}
        />
      </article>
      <section className="admin-card admin-payout-action">
        <h2>Transfer proof</h2>
        {payout.hasProof
          ? <p>Proof uploaded {formatAdminDate(payout.proofUploadedAt)}.</p>
          : !payout.canUploadProof
            ? <p>Proof can be added after an actionable payout has been recorded as paid.</p>
            : !activeProofRetry && <>
              <p>Optional proof for the seller. Hide account numbers if you wish.</p>
              <form className="admin-form" onSubmit={submitProofLater}>
                <label>Transfer screenshot
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseProofFile} />
                </label>
                {proofPreviewUrl && <img className="admin-payout-proof-preview" src={proofPreviewUrl} alt="Selected transfer screenshot preview" />}
                <button className="admin-button admin-button-primary" type="submit" disabled={!proofFile || Boolean(pending)}>
                  {pending === 'proof' ? 'Uploading…' : 'Upload proof'}
                </button>
              </form>
            </>}
        {activeProofRetry && (
          <div className="admin-payout-proof-retry" role="status">
            <p>Payment recorded. Proof upload failed - retry</p>
            <button className="admin-button" type="button" onClick={retryProofUpload} disabled={Boolean(pending)}>
              {pending === 'proof' ? 'Retrying…' : 'Retry'}
            </button>
          </div>
        )}
      </section>

      {approvalAllowed && (
        <form className="admin-card admin-form admin-payout-action" onSubmit={(event) => {
          event.preventDefault()
          performAction({
            name: 'approve',
            action: 'payout.approve',
            successMessage: 'Payout approved.',
            request: (stepUpGrant) => api.approveAdminSellerPayout(payoutId, { stepUpGrant }),
          })
        }}>
          <h2>Approve payout</h2>
          <p>A different Admin must approve this payout.</p>
          <label>Authenticator code
            <input
              value={codes.approve}
              onChange={(event) => setCodes((current) => ({ ...current, approve: event.target.value }))}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
          </label>
          <button className="admin-button admin-button-primary" type="submit" disabled={Boolean(pending)}>
            {pending === 'approve' ? 'Approving…' : 'Approve payout'}
          </button>
        </form>
      )}

      {paymentAllowed && (
        <form className="admin-card admin-form admin-payout-action" onSubmit={submitPaid}>
          <h2>Record manual payment</h2>
          <label>Method
            <select value={paidForm.method} onChange={(event) => updatePaidForm('method', event.target.value)}>
              <option value="bank">Bank</option>
              <option value="easypaisa">Easypaisa</option>
              <option value="jazzcash">JazzCash</option>
            </select>
          </label>
          <label>Transfer reference (6–100 characters)
            <input
              value={paidForm.transferReference}
              onChange={(event) => updatePaidForm('transferReference', event.target.value)}
              minLength={6}
              maxLength={100}
              required
            />
          </label>
          <label>Paid on (PKT)
            <input
              type="date"
              value={paidForm.paidOn}
              max={pakistanToday()}
              onChange={(event) => updatePaidForm('paidOn', event.target.value)}
              required
            />
          </label>
          <label>Admin note (optional)
            <textarea
              value={paidForm.note}
              onChange={(event) => updatePaidForm('note', event.target.value)}
              maxLength={300}
            />
          </label>
          <label>Transfer screenshot (optional)
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseProofFile} />
          </label>
          <p className="admin-form-help">Optional proof for the seller. Hide account numbers if you wish.</p>
          {proofPreviewUrl && <img className="admin-payout-proof-preview" src={proofPreviewUrl} alt="Selected transfer screenshot preview" />}
          <label>Authenticator code
            <input
              value={codes.paid}
              onChange={(event) => setCodes((current) => ({ ...current, paid: event.target.value }))}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
          </label>
          <button className="admin-button admin-button-primary" type="submit" disabled={Boolean(pending)}>
            {pending === 'paid' ? 'Saving…' : 'Mark paid'}
          </button>
        </form>
      )}

      {failureAllowed && (
        <form className="admin-card admin-form admin-payout-action" onSubmit={submitFailed}>
          <h2>Record failed transfer</h2>
          <label>Failure reason (3–300 characters)
            <textarea
              value={failureReason}
              onChange={(event) => setFailureReason(event.target.value)}
              minLength={3}
              maxLength={300}
              required
            />
          </label>
          <label>Authenticator code
            <input
              value={codes.failed}
              onChange={(event) => setCodes((current) => ({ ...current, failed: event.target.value }))}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
          </label>
          <button className="admin-button" type="submit" disabled={Boolean(pending)}>
            {pending === 'failed' ? 'Saving…' : 'Mark failed'}
          </button>
        </form>
      )}

      {retryAllowed && (
        <form className="admin-card admin-form admin-payout-action" onSubmit={(event) => {
          event.preventDefault()
          performAction({
            name: 'retry',
            action: 'payout.record',
            successMessage: 'A new payout attempt was created.',
            request: (stepUpGrant) => api.retryAdminSellerPayout(payoutId, { stepUpGrant }),
          })
        }}>
          <h2>Retry payout</h2>
          <p>A new payout attempt requires a fresh authenticator check and approval when applicable.</p>
          <label>Authenticator code
            <input
              value={codes.retry}
              onChange={(event) => setCodes((current) => ({ ...current, retry: event.target.value }))}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
          </label>
          <button className="admin-button admin-button-primary" type="submit" disabled={Boolean(pending)}>
            {pending === 'retry' ? 'Retrying…' : 'Create retry attempt'}
          </button>
        </form>
      )}
    </section>
  )
}
