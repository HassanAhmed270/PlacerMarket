import { useEffect, useState } from 'react'
import { api } from './lib/api.js'
import { adminErrorMessage } from './lib/admin.js'
import {
  formatPkr,
  payoutAgeLabel,
  payoutMaskedLabel,
  payoutMethodLabel,
  payoutOrderLabel,
  payoutShortId,
} from './lib/payouts.js'

const PAGE_SIZE = 25

export default function AdminReadyToPay() {
  const [payouts, setPayouts] = useState([])
  const [summary, setSummary] = useState(null)
  const [offset, setOffset] = useState(0)
  const [nextOffset, setNextOffset] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    function refreshWhenVisible() {
      if (document.visibilityState === 'visible') {
        setLoading(true)
        setError('')
        setReload((current) => current + 1)
      }
    }
    const timer = window.setInterval(refreshWhenVisible, 30_000)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [])

  useEffect(() => {
    let active = true
    api.getAdminSellerPayouts({
      status: 'initiated',
      sort: 'oldest',
      limit: PAGE_SIZE,
      offset,
    }).then((result) => {
      if (!Array.isArray(result?.payouts) || !result.summary ||
          !Number.isInteger(result.summary.count) || typeof result.summary.amount !== 'string') {
        throw new TypeError('The ready-to-pay response was invalid.')
      }
      if (!active) return
      setPayouts(result.payouts)
      setSummary(result.summary)
      setNextOffset(result.nextOffset)
    }).catch((cause) => {
      if (active) setError(adminErrorMessage(cause))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [offset, reload])

  function refreshQueue() {
    setLoading(true)
    setError('')
    setOffset(0)
    setReload((current) => current + 1)
  }

  return (
    <section>
      <header className="admin-toolbar">
        <div>
          <p className="admin-eyebrow">Orders &amp; money</p>
          <h1>Ready to pay</h1>
        </div>
        <button
          className="admin-button"
          type="button"
          onClick={refreshQueue}
          disabled={loading}
        >Refresh</button>
      </header>
      {summary && <p className="admin-ready-to-pay-total" role="status">
        {summary.count} payouts, {formatPkr(summary.amount)} to send
      </p>}
      {error && <p className="admin-error" role="alert">{error}</p>}
      {loading ? <p role="status">Loading ready-to-pay queue…</p> : error ? null : payouts.length === 0
        ? <p role="status">No initiated payouts need payment.</p>
        : <div className="admin-table-wrap">
          <table className="admin-payout-table admin-ready-to-pay-table">
            <caption className="admin-visually-hidden">Ready-to-pay seller payouts</caption>
            <thead>
              <tr>
                <th scope="col">Payout</th>
                <th scope="col">Order</th>
                <th scope="col">Seller</th>
                <th scope="col">Amount</th>
                <th scope="col">Method</th>
                <th scope="col">Payout details</th>
                <th scope="col">Approval</th>
                <th scope="col">Age</th>
                <th scope="col"><span className="admin-visually-hidden">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {payouts.map((payout) => (
                <tr key={payout.id}>
                  <td data-label="Payout">{payoutShortId(payout.id)}</td>
                  <td data-label="Order"><a href={`/admin/orders/${encodeURIComponent(payout.orderId)}`}>
                    {payoutOrderLabel(payout.orderId)}
                  </a></td>
                  <td data-label="Seller">{payout.sellerName || 'Seller name unavailable'}</td>
                  <td data-label="Amount">{formatPkr(payout.amount)}</td>
                  <td data-label="Method">{payoutMethodLabel(payout.method)}</td>
                  <td data-label="Payout details">{payoutMaskedLabel({
                    method: payout.method,
                    last4: payout.maskedLast4,
                    configured: Boolean(payout.maskedLast4),
                  })}</td>
                  <td data-label="Approval">{payout.requiresApproval && !payout.approvedBy
                    ? <span className="admin-payout-badge">Needs second approval</span>
                    : payout.approvedBy ? 'Approved' : 'Not required'}</td>
                  <td data-label="Age">{payoutAgeLabel(payout.initiatedAt)}</td>
                  <td className="admin-ready-to-pay-action" data-label="Action"><a className="admin-button" href={`/admin/seller-payouts/${encodeURIComponent(payout.id)}`}>Open</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
      {!loading && !error && summary?.count > PAGE_SIZE && (
        <nav className="admin-pagination" aria-label="Ready-to-pay pages">
          <button
            className="admin-button"
            type="button"
            onClick={() => {
              setLoading(true)
              setOffset((current) => Math.max(0, current - PAGE_SIZE))
            }}
            disabled={offset === 0}
          >Previous</button>
          <button
            className="admin-button"
            type="button"
            onClick={() => {
              setLoading(true)
              setOffset(nextOffset)
            }}
            disabled={nextOffset === null}
          >Next</button>
        </nav>
      )}
    </section>
  )
}
