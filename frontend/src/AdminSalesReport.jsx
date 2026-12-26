import { useEffect, useMemo, useState } from 'react'
import { api } from './lib/api.js'
import { adminErrorMessage } from './lib/admin.js'
import {
  formatPkr,
  netSalesAmount,
  payoutOrderLabel,
  salesReportPeriodRange,
} from './lib/payouts.js'
import { pakistanToday } from './lib/pakistanTime.js'
import './AdminSalesReport.css'

const PAGE_SIZE = 25
const METRICS = [
  ['completedOrders', 'Orders completed', 'Completed orders by Pakistan business date. Cancelled orders are excluded.'],
  ['grossItemSales', 'Gross item sales', 'Original item-price snapshots; delivery fees and refunds are separate.'],
  ['netSales', 'Net sales', 'Gross item sales minus refunds, calculated from the totals returned for this period.'],
  ['deliveryFees', 'Delivery fees', 'Original delivery-fee snapshots, shown separately from item sales.'],
  ['commissionEarned', 'Commission earned', 'Completed orders only; cancelled orders, full item refunds, and buyer-favor disputes are excluded. Partial refunds use the recorded settlement.'],
  ['commissionRealised', 'Commission realised', 'Earned commission for completed orders whose seller payout is paid.'],
  ['refundsTotal', 'Refunds', 'Succeeded item and delivery refunds for completed orders in this period.'],
  ['sellerPayoutsPaid', 'Seller payouts paid', 'Amounts recorded on paid payout rows, including payouts after a dispute outcome.'],
  ['stillOwed', 'Still owed', 'Held seller funds plus initiated payouts.'],
]

export default function AdminSalesReport() {
  const [period, setPeriod] = useState('last7')
  const [today, setToday] = useState(() => pakistanToday())
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [authenticatorCode, setAuthenticatorCode] = useState('')
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const [exportNotice, setExportNotice] = useState('')

  const dateRange = useMemo(() => salesReportPeriodRange(period, today, {
    from: customFrom,
    to: customTo,
  }), [period, customFrom, customTo, today])

  useEffect(() => {
    function refreshWhenVisible() {
      if (document.visibilityState === 'visible') {
        setToday(pakistanToday(new Date()))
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
    if (period === 'custom' && (!dateRange.from || !dateRange.to)) {
      return () => { active = false }
    }
    api.getAdminSalesReport({
      from: dateRange.from,
      to: dateRange.to,
      search,
      offset,
    }).then((result) => {
      if (!result || !result.totals || !Array.isArray(result.sellers) || !Array.isArray(result.dataIssues)) {
        throw new TypeError('The sales report response was invalid.')
      }
      if (active) setReport(result)
    }).catch((cause) => {
      if (active) setError(adminErrorMessage(cause))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [dateRange.from, dateRange.to, search, offset, period, reload])

  function changePeriod(value) {
    if (value === 'custom' && period !== 'custom') {
      const currentRange = salesReportPeriodRange(period, today)
      setCustomFrom(currentRange.from)
      setCustomTo(currentRange.to)
    }
    setLoading(true)
    setError('')
    if (value === 'custom') setReport(null)
    setPeriod(value)
    setOffset(0)
  }

  function changeCustomDate(field, value) {
    const nextFrom = field === 'from' ? value : customFrom
    const nextTo = field === 'to' ? value : customTo
    setCustomFrom(nextFrom)
    setCustomTo(nextTo)
    setOffset(0)
    if (nextFrom && nextTo) {
      setLoading(true)
      setError('')
    } else {
      setLoading(false)
      setError('')
      setReport(null)
    }
  }

  function refreshReport() {
    setLoading(true)
    setError('')
    setReload((current) => current + 1)
  }

  async function exportCsv(event) {
    event.preventDefault()
    setExportError('')
    setExportNotice('')
    if (!authenticatorCode.trim()) {
      setExportError('Enter your authenticator code to export the sales report.')
      return
    }
    setExporting(true)
    try {
      const stepUp = await api.createStepUpGrant('payout.export', authenticatorCode)
      const csv = await api.exportAdminSalesReport(dateRange, stepUp.grant)
      const objectUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = 'sales-report.csv'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
      setExportNotice('Sales report CSV downloaded.')
    } catch (cause) {
      setExportError(adminErrorMessage(cause))
    } finally {
      setAuthenticatorCode('')
      setExporting(false)
    }
  }

  return (
    <section>
      <header className="admin-toolbar">
        <div>
          <p className="admin-eyebrow">Orders &amp; money</p>
          <h1>Sales report</h1>
        </div>
        <div className="admin-sales-controls">
          <label>Period
            <select value={period} onChange={(event) => changePeriod(event.target.value)}>
              <option value="today">Today</option>
              <option value="last7">Last 7 days</option>
              <option value="thisMonth">This month</option>
              <option value="custom">Custom range</option>
            </select>
          </label>
          {period === 'custom' && <>
            <label>From
              <input type="date" value={customFrom} onChange={(event) => changeCustomDate('from', event.target.value)} />
            </label>
            <label>To
              <input type="date" value={customTo} onChange={(event) => changeCustomDate('to', event.target.value)} />
            </label>
          </>}
          <button className="admin-button" type="button" onClick={refreshReport} disabled={loading}>
            Refresh report
          </button>
        </div>
      </header>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {report && <p className="admin-sales-period" role="status">
        {report.period.from} to {report.period.to} · Pakistan business dates
      </p>}
      {report && <div className="admin-sales-metrics">
        {METRICS.map(([key, label, help]) => (
          <article className="admin-sales-metric" key={key} title={help}>
            <h2>{label}</h2>
            <strong>{key === 'completedOrders'
              ? report.totals[key]
              : formatPkr(key === 'netSales'
                ? netSalesAmount(report.totals.grossItemSales, report.totals.refundsTotal)
                : report.totals[key])}</strong>
            <p>{help}</p>
          </article>
        ))}
      </div>}
      {report?.dataIssues.length > 0 && <section className="admin-sales-issues" aria-labelledby="admin-sales-issues-title">
        <h2 id="admin-sales-issues-title">Financial data needs review</h2>
        <p>{report.dataIssues.length} source mismatch(es) are listed; commission values with inconsistent settlement snapshots are omitted.</p>
        <ul>
          {report.dataIssues.map((issue, index) => (
            <li key={`${issue.orderId}-${issue.reason}-${index}`}>
              {issue.sellerName} · {payoutOrderLabel(issue.orderId)} · {issue.reason}
            </li>
          ))}
        </ul>
      </section>}
      {!loading && !error && !report && period === 'custom' && (
        <p className="admin-sales-empty" role="status">Choose both dates to view sales.</p>
      )}
      {loading ? <p role="status">Loading sales report…</p> : error ? null : report?.totals.completedOrders === 0
        ? <p className="admin-sales-empty" role="status">No completed sales in this period.</p>
        : report ? <>
          <div className="admin-toolbar admin-sales-seller-toolbar">
            <h2>Sales by seller</h2>
            <label>Search seller name
              <input
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value)
                  setOffset(0)
                  setLoading(true)
                  setError('')
                }}
                maxLength={100}
              />
            </label>
          </div>
          {report?.sellers.length === 0 ? <p role="status">No sellers match this search.</p>
            : <div className="admin-table-wrap">
              <table className="admin-sales-table">
                <caption className="admin-visually-hidden">Sales and payouts by seller</caption>
                <thead>
                  <tr>
                    <th scope="col">Seller</th>
                    <th scope="col">Orders</th>
                    <th scope="col">Sales</th>
                    <th scope="col">Commission earned</th>
                    <th scope="col">Commission realised</th>
                    <th scope="col">Paid out</th>
                    <th scope="col">Still owed</th>
                  </tr>
                </thead>
                <tbody>
                  {report.sellers.map((seller, index) => (
                    <tr key={`${seller.sellerName}-${index}`}>
                      <th scope="row">{seller.sellerName}</th>
                      <td>{seller.orders}</td>
                      <td>{formatPkr(seller.sales)}</td>
                      <td>{formatPkr(seller.commissionEarned)}</td>
                      <td>{formatPkr(seller.commissionRealised)}</td>
                      <td>{formatPkr(seller.paidOut)}</td>
                      <td>{formatPkr(seller.stillOwed)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>}
          {(offset > 0 || report?.nextOffset !== null) && <nav className="admin-pagination" aria-label="Seller report pages">
            <button className="admin-button" type="button" onClick={() => {
              setLoading(true)
              setOffset(Math.max(0, offset - PAGE_SIZE))
            }} disabled={offset === 0}>
              Previous
            </button>
            <button className="admin-button" type="button" onClick={() => {
              setLoading(true)
              setOffset(report.nextOffset)
            }} disabled={report?.nextOffset === null}>
              Next
            </button>
          </nav>}
        </> : null}
      <section className="admin-card admin-sales-export" aria-labelledby="admin-sales-export-title">
        <h2 id="admin-sales-export-title">Export sales report CSV</h2>
        <p>A fresh authenticator check is required. Export includes seller names and report amounts only.</p>
        {exportError && <p className="admin-error" role="alert">{exportError}</p>}
        {exportNotice && <p className="admin-notice" role="status">{exportNotice}</p>}
        <form className="admin-form" onSubmit={exportCsv}>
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
          <button className="admin-button admin-button-primary" type="submit" disabled={exporting || (period === 'custom' && (!dateRange.from || !dateRange.to))}>
            {exporting ? 'Exporting…' : 'Download CSV'}
          </button>
        </form>
      </section>
    </section>
  )
}
