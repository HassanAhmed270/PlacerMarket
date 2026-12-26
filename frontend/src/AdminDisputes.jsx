import { useEffect, useRef, useState } from 'react'
import { api } from './lib/api.js'
import { AdminContactDisclosure } from './AdminLayout.jsx'
import {
  adminErrorMessage,
  adminStatusLabel,
  formatAdminDate,
  normalizeDisputeResolutionAmount,
  validateDisputeResolution,
  canResolveDispute,
} from './lib/admin.js'

const DISPUTE_STATUSES = ['open', 'seller_responded', 'resolved_refund', 'resolved_release']

export default function AdminDisputes({ canResolve = true, canRevealContact = true }) {
  const [status, setStatus] = useState('')
  const [disputes, setDisputes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [resolutionNotice, setResolutionNotice] = useState('')

  useEffect(() => {
    let active = true
    api.getAdminDisputes({ status }).then((result) => {
      if (active) setDisputes(Array.isArray(result) ? result : [])
    }).catch((cause) => {
      if (active) setError(adminErrorMessage(cause))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [status, reload])

  function changeStatus(value) {
    setLoading(true)
    setError('')
    setStatus(value)
  }

  function reloadDisputes() {
    setLoading(true)
    setError('')
    setReload((value) => value + 1)
  }

  return (
    <section>
      <div className="admin-toolbar">
        <div><p className="admin-eyebrow">Case review</p><h1>Disputes</h1></div>
        <div className="admin-filter">
          <label>Status
            <select value={status} onChange={(event) => changeStatus(event.target.value)}>
              <option value="">All statuses</option>
              {DISPUTE_STATUSES.map((value) => <option key={value} value={value}>{adminStatusLabel(value)}</option>)}
            </select>
          </label>
        </div>
      </div>
      <p>Evidence links are shown as text and are not opened automatically.</p>
      {resolutionNotice && <p className="admin-notice" role="status">{resolutionNotice}</p>}
      {error && <p className="admin-error" role="alert">{error}</p>}
      {loading ? <p role="status">Loading disputes…</p> : disputes.length === 0
        ? <p role="status">No disputes found.</p>
        : <div className="admin-list">
          {disputes.map((dispute) => (
            <DisputeRow
              key={dispute.id}
              dispute={dispute}
              canResolve={canResolve}
              canRevealContact={canRevealContact}
              onError={setError}
              onResolved={reloadDisputes}
              onResolutionNotice={setResolutionNotice}
            />
          ))}
        </div>}
    </section>
  )
}

function DisputeRow({ dispute, canResolve, canRevealContact, onError, onResolved, onResolutionNotice }) {
  const [evidence, setEvidence] = useState(null)
  const [evidenceLoading, setEvidenceLoading] = useState(false)
  const [pending, setPending] = useState(false)
  const [succeeded, setSucceeded] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [outcome, setOutcome] = useState('')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [sellerAtFault, setSellerAtFault] = useState(false)
  const [authenticatorCode, setAuthenticatorCode] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const errorRef = useRef(null)
  const unresolved = ['open', 'seller_responded'].includes(dispute.status)
  const orderId = dispute.order_id || dispute.orderId

  function clearEditError() {
    if (error) setError('')
  }

  function showInlineError(message) {
    setError(message)
    window.requestAnimationFrame(() => {
      errorRef.current?.scrollIntoView({ block: 'nearest' })
      errorRef.current?.focus()
    })
  }

  async function toggleEvidence() {
    if (evidence) {
      setEvidence(null)
      return
    }
    setEvidenceLoading(true)
    onError('')
    try {
      const result = await api.getAdminDisputeEvidence(dispute.id)
      setEvidence(Array.isArray(result) ? result : [])
    } catch (cause) {
      onError(adminErrorMessage(cause))
    } finally {
      setEvidenceLoading(false)
    }
  }

  async function submit(event) {
    event.preventDefault()
    const validation = validateDisputeResolution({
      outcome,
      amount,
      reason,
      authenticatorCode,
    })
    if (validation) {
      showInlineError(validation)
      return
    }
    if (!confirmed) {
      showInlineError('Confirm that the dispute resolution is accurate.')
      return
    }
    setPending(true)
    setError('')
    setNotice('')
    try {
      const stepUp = await api.createStepUpGrant('refund.decide', authenticatorCode.trim())
      const payload = {
        outcome,
        reason: reason.trim(),
        sellerAtFault: outcome === 'seller_favor' ? false : Boolean(sellerAtFault),
        stepUpGrant: stepUp.grant,
      }
      if (outcome !== 'seller_favor') {
        payload.amount = normalizeDisputeResolutionAmount(amount)
      }
      const result = await api.resolveAdminDispute(dispute.id, payload)
      const refund = result?.refund
      const outcomeLabel = outcome === 'buyer_favor'
        ? 'Resolved for the buyer'
        : outcome === 'split' ? 'Dispute split' : 'Resolved for the seller'
      const message = [
        `${outcomeLabel}.`,
        refund?.amount ? `Refund amount: PKR ${refund.amount}.` : '',
        refund?.refundId ? `Refund ID: ${refund.refundId}.` : '',
      ].filter(Boolean).join(' ')
      setNotice(message)
      onResolutionNotice(message)
      setSucceeded(true)
      onResolved()
    } catch (cause) {
      showInlineError(adminErrorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  const refundableHint = [
    dispute.refundableAmount,
    dispute.refundableBalance,
    dispute.orderTotal,
    dispute.orderTotalAmount,
  ].find((value) => typeof value === 'string' || typeof value === 'number')
  const buyerReason = dispute.reasonText || dispute.reason_text
  const sellerResponse = dispute.sellerResponseText || dispute.seller_response_text
  const sellerRespondedAt = dispute.sellerRespondedAt || dispute.seller_responded_at
  const deliveryFee = dispute.deliveryFee ?? dispute.delivery_fee ?? dispute.amounts?.deliveryFee

  return (
    <article className="admin-card admin-row">
      <h2>{adminStatusLabel(dispute.status)}</h2>
      <p><a href={`/admin/orders/${encodeURIComponent(orderId || '')}`}>Open order</a> · Filed {formatAdminDate(dispute.created_at || dispute.createdAt)}</p>
      {canRevealContact && dispute.buyer && <AdminContactDisclosure
        userId={dispute.buyer.id}
        displayName={dispute.buyer.displayName}
        emailMasked={dispute.buyer.emailMasked}
        phoneMasked={dispute.buyer.phoneMasked}
        context={{ disputeId: dispute.id }}
        canReveal={canRevealContact}
      />}
      {canRevealContact && dispute.seller && <AdminContactDisclosure
        userId={dispute.seller.id}
        displayName={dispute.seller.displayName}
        emailMasked={dispute.seller.emailMasked}
        phoneMasked={dispute.seller.phoneMasked}
        context={{ disputeId: dispute.id }}
        canReveal={canRevealContact}
      />}
      {buyerReason && <p><strong>Buyer's reason:</strong> {buyerReason}</p>}
      {sellerResponse && <p><strong>Seller's response:</strong> {sellerResponse}{sellerRespondedAt ? ` (${formatAdminDate(sellerRespondedAt)})` : ''}</p>}
      <button className="admin-button" type="button" onClick={toggleEvidence} disabled={evidenceLoading}>
        {evidenceLoading ? 'Loading evidence…' : evidence ? 'Hide evidence' : 'View evidence'}
      </button>
      {evidence && (evidence.length
        ? <ul>
          {evidence.map((item) => (
            <li key={item.id}>
              {item.file_url || item.fileUrl || item.mediaReference || 'Evidence item'}
              {item.note ? ` · ${item.note}` : ''}
              {item.uploaded_by || item.uploadedBy || item.submittedBy
                ? ` · Added by ${item.uploaded_by || item.uploadedBy || item.submittedBy}`
                : ''}
              {` · ${formatAdminDate(item.created_at || item.createdAt)}`}
            </li>
          ))}
        </ul>
        : <p role="status">No evidence attached.</p>)}
      {canResolveDispute(canResolve, unresolved) ? (
        <form className="admin-form admin-inline-confirm" noValidate onSubmit={submit}>
          <label>Outcome
            <select
              name="outcome"
              value={outcome}
              required
              disabled={pending || succeeded}
              onChange={(event) => {
                setOutcome(event.target.value)
                clearEditError()
                if (event.target.value === 'seller_favor') setAmount('')
              }}
            >
              <option value="">Choose an outcome</option>
              <option value="buyer_favor">Resolve for the buyer (refund)</option>
              <option value="split">Split</option>
              <option value="seller_favor">Resolve for the seller (no refund)</option>
            </select>
          </label>
          {outcome !== 'seller_favor' && (
            <label>Amount to buyer (PKR)
              <input
                name="amount"
                inputMode="decimal"
                required
                value={amount}
                disabled={pending || succeeded}
                onChange={(event) => {
                  setAmount(event.target.value)
                  clearEditError()
                }}
              />
              {refundableHint !== undefined && <small>Available total/refundable amount: {refundableHint}</small>}
              {deliveryFee !== undefined && <small>Delivery fee: PKR {deliveryFee}</small>}
              {outcome !== 'seller_favor' && <small>Tick 'Seller at fault' to include the delivery fee in the refund</small>}
            </label>
          )}
          <label>Reason
            <textarea
              name="reason"
              maxLength="300"
              required
              value={reason}
              disabled={pending || succeeded}
              onChange={(event) => {
                setReason(event.target.value)
                clearEditError()
              }}
            />
          </label>
          {outcome !== 'seller_favor' && <label>
            <input
              type="checkbox"
              checked={sellerAtFault}
              disabled={pending || succeeded}
              onChange={(event) => {
                setSellerAtFault(event.target.checked)
                clearEditError()
              }}
            />
            Seller at fault
          </label>}
          <label>Authenticator code
            <input
              name="authenticatorCode"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={authenticatorCode}
              disabled={pending || succeeded}
              onChange={(event) => {
                setAuthenticatorCode(event.target.value)
                clearEditError()
              }}
            />
          </label>
          <p>
            {outcome === 'seller_favor'
              ? 'No refund. An Admin can release the payout from the order page once the hold ends.'
              : 'Issues a refund to the buyer through the payment provider. This cannot be undone.'}
          </p>
          <label><input type="checkbox" checked={confirmed} disabled={pending || succeeded} onChange={(event) => { setConfirmed(event.target.checked); clearEditError() }} /> I confirm this resolution is accurate.</label>
          {error && <p ref={errorRef} tabIndex="-1" className="admin-error" role="alert">{error}</p>}
          {notice && <p className="admin-notice" role="status">{notice}</p>}
          <button className="admin-button admin-button-primary" type="submit" disabled={pending || succeeded || !confirmed}>
            {pending ? 'Resolving…' : 'Resolve dispute'}
          </button>
        </form>
      ) : unresolved ? <p>Read-only evidence view. Resolution is not available in this account.</p>
        : <p>Dispute resolved. No further resolution action is available.</p>}
    </article>
  )
}
