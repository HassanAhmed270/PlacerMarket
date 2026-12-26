import { useEffect, useState } from 'react'
import { api } from './lib/api.js'
import { AdminContactDisclosure } from './AdminLayout.jsx'
import {
  adminErrorMessage,
  formatAdminDate,
  validateIdentityVerification,
  validateSellerApplicationDecision,
} from './lib/admin.js'

export default function AdminSellerApplications({ canRevealContact = true }) {
  const [status, setStatus] = useState('pending')
  const [applications, setApplications] = useState([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true
    api.getAdminApplications(status).then((result) => {
      if (active) setApplications(Array.isArray(result) ? result : [])
    }).catch((cause) => {
      if (active) setError(adminErrorMessage(cause))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [status, retry])

  function changeStatus(value) {
    setError('')
    setNotice('')
    setLoading(true)
    setStatus(value)
  }

  function refresh() {
    setApplications([])
    setError('')
    setLoading(true)
    setRetry((value) => value + 1)
  }

  async function review(application, decision, reason) {
    const validation = validateSellerApplicationDecision({ decision, reason, confirmed: true })
    if (validation) {
      setError(validation)
      return
    }
    setBusyId(application.id)
    setError('')
    setNotice('')
    try {
      await api.reviewSellerApplication(application.id, decision, decision === 'rejected' ? reason.trim() : undefined)
      setNotice(`Application ${decision}.`)
      refresh()
    } catch (cause) {
      setError(adminErrorMessage(cause))
    } finally {
      setBusyId('')
    }
  }

  async function verifyIdentity(application, input) {
    if (busyId) return
    const validation = validateIdentityVerification(input)
    if (validation) {
      setError(validation)
      return
    }
    setBusyId(application.id)
    setError('')
    setNotice('')
    try {
      const stepUp = await api.createStepUpGrant('identity.verify', input.authenticatorCode.trim())
      await api.verifySellerIdentity(application.user_id, {
        note: input.note.trim(),
        stepUpGrant: stepUp.grant,
      })
      setNotice('Seller identity verified.')
      refresh()
    } catch (cause) {
      setError(adminErrorMessage(cause))
    } finally {
      setBusyId('')
    }
  }

  return <section className="admin-seller-applications">
    <div className="admin-toolbar">
      <div><p className="admin-eyebrow">Review</p><h1>Seller applications</h1></div>
      <div className="admin-filter">
        <label>Status
          <select value={status} onChange={(event) => changeStatus(event.target.value)}>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
        <button className="admin-button" type="button" onClick={refresh} disabled={loading}>Refresh</button>
      </div>
    </div>
    {error && <p className="admin-error" role="alert">{error}</p>}
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {loading ? <p className="admin-loading" role="status">Loading seller applications…</p> : applications.length === 0
      ? <p role="status">No {status} seller applications.</p>
      : <div className="admin-list">{applications.map((application) => <SellerApplicationCard
        key={application.id}
        application={application}
        canRevealContact={canRevealContact}
        busy={busyId === application.id}
        onReview={review}
        onVerify={verifyIdentity}
      />)}</div>}
  </section>
}

function SellerApplicationCard({ application, canRevealContact, busy, onReview, onVerify }) {
  const [reason, setReason] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [verificationNote, setVerificationNote] = useState('')
  const [verificationConfirmed, setVerificationConfirmed] = useState(false)
  const [authenticatorCode, setAuthenticatorCode] = useState('')
  const isPending = application.status === 'pending'
  return <article className="admin-card admin-row">
    <h2>{application.full_name || 'Seller applicant'}</h2>
    <p><strong>City:</strong> {application.city_name || 'Not selected'}</p>
    {canRevealContact && <AdminContactDisclosure
      userId={application.user_id}
      displayName={application.full_name || 'Seller applicant'}
      emailMasked={application.emailMasked}
      phoneMasked={application.phoneMasked}
      context={{ applicationId: application.id }}
      canReveal={canRevealContact}
    />}
    <p><strong>Submitted:</strong> {formatAdminDate(application.created_at)}</p>
    <p><strong>Why they want to sell:</strong> {application.reason_for_selling}</p>
    <p><strong>What they plan to sell:</strong> {application.what_will_sell}</p>
    {application.rejection_reason && <p><strong>Rejection reason:</strong> {application.rejection_reason}</p>}
    {application.status === 'approved' && (
      <section className="admin-seller-identity" aria-label="Seller identity verification">
        <span className={`admin-role-chip admin-identity-chip ${application.idVerified ? 'admin-identity-verified' : 'admin-identity-unverified'}`}>
          {application.idVerified
            ? `Verified on ${formatAdminDate(application.verifiedAt)} by ${application.verifiedBy || 'Admin'}`
            : 'Not verified'}
        </span>
        {application.idVerified
          ? <p>Held funds for this seller can now be released from Held funds.</p>
          : <form className="admin-form" noValidate onSubmit={(event) => {
            event.preventDefault()
            onVerify(application, {
              note: verificationNote,
              confirmed: verificationConfirmed,
              authenticatorCode,
            })
          }}>
            <h3>Verify identity</h3>
            <label>Note (required, 3-300 characters)
              <textarea
                value={verificationNote}
                minLength={3}
                maxLength={300}
                required
                onChange={(event) => setVerificationNote(event.target.value)}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={verificationConfirmed}
                onChange={(event) => setVerificationConfirmed(event.target.checked)}
              /> I checked this seller's identity documents
            </label>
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
            <button className="admin-button admin-button-primary" type="submit" disabled={busy}>
              {busy ? 'Verifying…' : 'Verify identity'}
            </button>
          </form>}
      </section>
    )}
    {isPending && <>
      <label>Rejection reason
        <textarea value={reason} maxLength="500" rows="3" onChange={(event) => { setReason(event.target.value); setConfirmation('') }} />
      </label>
      {!confirmation ? <div className="admin-seller-actions">
        <button className="admin-button admin-button-primary" type="button" disabled={busy} onClick={() => setConfirmation('approved')}>Approve</button>
        <button className="admin-button" type="button" disabled={busy || !reason.trim()} onClick={() => setConfirmation('rejected')}>Reject</button>
      </div> : <div className="admin-inline-confirm" role="group" aria-label={`Confirm ${confirmation}`}>
        <p>{confirmation === 'approved' ? 'Approval gives this account seller access.' : `Reject this application with reason: ${reason.trim()}`}</p>
        <div className="admin-seller-actions">
          <button className="admin-button admin-button-primary" type="button" disabled={busy} onClick={() => onReview(application, confirmation, reason)}>
            {busy ? 'Saving…' : `Confirm ${confirmation}`}
          </button>
          <button className="admin-button" type="button" disabled={busy} onClick={() => setConfirmation('')}>Cancel</button>
        </div>
      </div>}
    </>}
  </article>
}
