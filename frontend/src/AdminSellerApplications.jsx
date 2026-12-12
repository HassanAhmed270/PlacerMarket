import { useEffect, useState } from 'react'
import { api } from './lib/api.js'
import { adminErrorMessage, formatAdminDate, validateSellerApplicationDecision } from './lib/admin.js'

export default function AdminSellerApplications() {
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
        busy={busyId === application.id}
        onReview={review}
      />)}</div>}
  </section>
}

function SellerApplicationCard({ application, busy, onReview }) {
  const [reason, setReason] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const isPending = application.status === 'pending'
  return <article className="admin-card admin-row">
    <h2>{application.full_name || 'Seller applicant'}</h2>
    <p><strong>Phone:</strong> {application.phone || 'Not provided'} · <strong>City:</strong> {application.city_name || 'Not selected'}</p>
    <p><strong>Submitted:</strong> {formatAdminDate(application.created_at)}</p>
    <p><strong>Why they want to sell:</strong> {application.reason_for_selling}</p>
    <p><strong>What they plan to sell:</strong> {application.what_will_sell}</p>
    {application.rejection_reason && <p><strong>Rejection reason:</strong> {application.rejection_reason}</p>}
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
