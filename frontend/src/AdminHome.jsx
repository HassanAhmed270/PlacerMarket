import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from './lib/api.js'
import { canAccess } from './lib/navigation.js'
import { formatPakistanDate } from './lib/pakistanTime.js'
import { formatPkr } from './lib/payouts.js'
import { buildQueueCards, countLabel, emptyState } from './lib/adminHome.js'
import './AdminHome.css'

const DISPUTE_LIMIT = 50
const REFUND_LIMIT = 20
const ADMIN_LIST_LIMIT = 100

function queuePermitted(href, role) {
  return canAccess('/admin', { role }) && canAccess(href, { role })
}

function requireArray(value, name) {
  if (!Array.isArray(value)) throw new TypeError(`The ${name} queue response was invalid.`)
  return value
}

function requireArrayProperty(value, key, name) {
  if (!value || !Array.isArray(value[key])) throw new TypeError(`The ${name} queue response was invalid.`)
  return value[key]
}

async function fetchQueueCount(card, role) {
  if (card.id === 'disputes') {
    if (!queuePermitted('/admin/disputes', role)) throw new Error('Queue permission was not granted.')
    const [open, sellerResponded] = await Promise.all([
      api.getAdminDisputes({ status: 'open', limit: DISPUTE_LIMIT }),
      api.getAdminDisputes({ status: 'seller_responded', limit: DISPUTE_LIMIT }),
    ])
    const openItems = requireArray(open, 'open disputes')
    const respondedItems = requireArray(sellerResponded, 'seller-responded disputes')
    return {
      count: openItems.length + respondedItems.length,
      limitReached: openItems.length === DISPUTE_LIMIT || respondedItems.length === DISPUTE_LIMIT,
    }
  }
  if (card.id === 'refunds') {
    if (!queuePermitted('/admin/refunds', role)) throw new Error('Queue permission was not granted.')
    const result = await api.getAdminRefundsNeedingAttention({ limit: REFUND_LIMIT })
    const refunds = requireArrayProperty(result, 'refunds', 'refund attention')
    return { count: refunds.length, limitReached: refunds.length === REFUND_LIMIT }
  }
  if (card.id === 'sellerPayouts') {
    if (!queuePermitted('/admin/ready-to-pay', role)) throw new Error('Queue permission was not granted.')
    const result = await api.getAdminSellerPayouts({ status: 'initiated', sort: 'oldest', limit: 1 })
    if (!result?.summary || !Number.isInteger(result.summary.count) || typeof result.summary.amount !== 'string') {
      throw new TypeError('The ready-to-pay summary response was invalid.')
    }
    return { count: result.summary.count, amount: result.summary.amount, limitReached: false }
  }
  if (card.id === 'heldFunds') {
    if (!queuePermitted('/admin/held-funds', role)) throw new Error('Queue permission was not granted.')
    const result = await api.getAdminHeldFunds({ state: 'held', limit: ADMIN_LIST_LIMIT })
    const heldFunds = requireArrayProperty(result, 'heldFunds', 'held funds')
    return { count: heldFunds.length, limitReached: heldFunds.length === ADMIN_LIST_LIMIT }
  }
  if (card.id === 'exceptions') {
    if (!queuePermitted('/admin/exceptions', role)) throw new Error('Queue permission was not granted.')
    const exceptions = requireArray(await api.getAdminExceptions({
      status: 'unresolved',
      kind: '',
      limit: ADMIN_LIST_LIMIT,
    }), 'order exceptions')
    return { count: exceptions.length, limitReached: exceptions.length === ADMIN_LIST_LIMIT }
  }
  if (card.id === 'sellerApplications') {
    if (!queuePermitted('/admin/seller-applications', role)) throw new Error('Queue permission was not granted.')
    const applications = requireArray(await api.getAdminApplications('pending'), 'seller applications')
    return { count: applications.length, limitReached: false }
  }
  if (card.id === 'listingReview') {
    if (!queuePermitted('/admin/listing-review', role)) throw new Error('Queue permission was not granted.')
    const listings = requireArray(await api.getListingModerationQueue(), 'listing review')
    return { count: listings.length, limitReached: false }
  }
  throw new TypeError('Unknown Admin Home queue card.')
}

export default function AdminHome({ role }) {
  const cards = useMemo(() => buildQueueCards((href) => queuePermitted(href, role)), [role])
  const [today] = useState(() => formatPakistanDate(new Date()))
  const [queueState, setQueueState] = useState(() => Object.fromEntries(
    cards.map((card) => [card.id, { status: 'loading', count: null, amount: null, limitReached: false }]),
  ))
  const [refreshKey, setRefreshKey] = useState(0)

  const loadCard = useCallback((card) => {
    fetchQueueCount(card, role).then((result) => {
      setQueueState((current) => ({
        ...current,
        [card.id]: { status: 'loaded', ...result },
      }))
    }).catch(() => {
      setQueueState((current) => ({
        ...current,
        [card.id]: { status: 'error', count: null, amount: null, limitReached: false },
      }))
    })
  }, [role])

  useEffect(() => {
    cards.forEach(loadCard)
  }, [cards, loadCard, refreshKey])

  function refreshAll() {
    setQueueState((current) => ({
      ...current,
      ...Object.fromEntries(cards.map((card) => [
        card.id,
        { status: 'loading', count: null, amount: null, limitReached: false },
      ])),
    }))
    setRefreshKey((current) => current + 1)
  }

  function retryCard(card) {
    setQueueState((current) => ({
      ...current,
      [card.id]: { status: 'loading', count: null, amount: null, limitReached: false },
    }))
    loadCard(card)
  }

  const cardsWithState = cards.map((card) => ({ ...queueState[card.id], id: card.id }))

  return (
    <section className="admin-home">
      <header className="admin-home-heading">
        <div>
          <p className="admin-eyebrow">Admin overview</p>
          <h1>Today</h1>
          <time>{today}</time>
        </div>
        <button className="admin-button" type="button" onClick={refreshAll}>Refresh</button>
      </header>
      {emptyState(cardsWithState) && <p className="admin-home-empty" role="status">Nothing is waiting for you.</p>}
      <div className="admin-queue-grid">
        {cards.map((card) => {
          const state = queueState[card.id] || { status: 'loading' }
          const count = state.status === 'loaded'
            ? state.limitReached
              ? countLabel(state.count, state.count)
              : countLabel(state.count, card.limit)
            : null
          return (
            <article className="admin-queue-card" key={card.id}>
              <a className="admin-queue-card-link" href={card.href}>
                <span className="admin-queue-card-title">{card.title}</span>
                <strong className="admin-queue-card-count" aria-live="polite">
                  {state.status === 'loading' ? <span className="admin-home-skeleton" role="status">Loading</span>
                    : state.status === 'error' ? "Couldn't load"
                      : card.id === 'sellerPayouts' ? `${state.count} payouts` : count}
                </strong>
                <span className="admin-queue-card-meaning">{card.id === 'sellerPayouts' && state.status === 'loaded'
                  ? `${formatPkr(state.amount)} to send`
                  : card.meaning}</span>
                {state.status === 'loaded' && state.limitReached && <small>{card.limitNote}</small>}
              </a>
              {state.status === 'error' && <button
                className="admin-text-button admin-queue-retry"
                type="button"
                onClick={() => retryCard(card)}
              >Retry</button>}
            </article>
          )
        })}
      </div>
    </section>
  )
}
