import { formatPakistanDateTime } from './pakistanTime.js'

const STATUS_MESSAGES = {
  funded: {
    title: 'Paid',
    message: 'Payment is confirmed.',
  },
  handed_to_delivery: {
    title: 'Handed to delivery',
    message: 'The order has been handed to the delivery partner.',
  },
  held: {
    title: 'Delivered',
    message: 'The order has been marked delivered.',
  },
  delivered: {
    title: 'Delivered',
    message: 'The order has been marked delivered.',
  },
  completed: {
    title: 'Order complete',
    message: 'This order is complete.',
  },
  cancelled: {
    title: 'Order cancelled',
    message: 'This order was cancelled.',
  },
}

export function getSellerOrderStatusMessage(status) {
  return STATUS_MESSAGES[status] || {
    title: 'Order status',
    message: 'The latest order status is shown here.',
  }
}

export function getSellerHandoverDeadline(status, deadlineAt, now) {
  if (status !== 'funded') return { text: '', overdue: false }

  const deadline = Date.parse(deadlineAt)
  if (!Number.isFinite(deadline)) return { text: '', overdue: false }

  return {
    text: `Handover deadline: ${formatPakistanDateTime(deadline)}`,
    overdue: deadline < now,
  }
}

export function getSellerPayoutLabel(state) {
  if (state === 'held') {
    return 'Payout held. Our team releases it manually after the hold and complaint periods.'
  }
  if (state === 'paused_for_dispute') return 'Payout paused because of a dispute.'
  if (state === 'released' || state === 'force_released') return 'Payout released.'
  if (state === null || state === undefined) return 'No payout hold yet.'
  return 'Payout status unavailable.'
}

function formatPkr(amount) {
  if (typeof amount !== 'string') return '—'
  const match = /^(-?)(\d+)(\.\d+)?$/.exec(amount.trim())
  if (!match) return '—'
  const whole = match[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `PKR ${match[1]}${whole}${match[3] || ''}`
}

export function getSellerEarningsRows(order) {
  const earnings = order?.earnings
  if (!earnings) return []

  return [
    { label: 'Item price', value: formatPkr(order.itemPrice) },
    {
      label: `Commission (${earnings.commissionPercent}%)`,
      value: formatPkr(earnings.commissionAmount),
    },
    { label: 'Your net earnings', value: formatPkr(earnings.sellerNetAmount) },
  ]
}

export function getSellerPayoutStatusLabel(order, now = Date.now()) {
  if (
    order?.status === 'refunded' ||
    order?.status === 'cancelled' ||
    order?.disputeStatus === 'resolved_refund' ||
    order?.disputeOutcome === 'buyer_favor'
  ) {
    return 'Refunded to the buyer. No payout for this order.'
  }

  const payout = order?.payout
  if (payout?.status === 'initiated') {
    return 'Payout approved. The admin is preparing your transfer.'
  }
  if (payout?.status === 'paid') {
    return `Paid on ${payout.paidOn || 'date unavailable'} via ${payout.method || 'method unavailable'}. Reference ${payout.transferReference || 'not available'}.`
  }
  if (payout?.status === 'failed') {
    return 'Payout failed. Support will contact you.'
  }
  if (order?.fundsHeldForVerification) return 'Waiting for identity verification'
  if (order?.payoutHoldState === 'held' && order?.payoutHoldEarliestReleaseAt) {
    const releaseTime = Date.parse(order.payoutHoldEarliestReleaseAt)
    if (Number.isFinite(releaseTime) && now < releaseTime) {
      return `Held until ${formatPakistanDateTime(order.payoutHoldEarliestReleaseAt)}`
    }
  }
  if (order?.payoutHoldState === 'released' || order?.payoutHoldState === 'force_released') {
    return payout ? 'Payout status unavailable' : 'Payout is being set up by the admin'
  }
  return 'Not yet released'
}

export function getHeldFundsBanner(order) {
  return order?.fundsHeldForVerification === true
    ? 'Payout is held until seller identity verification is complete.'
    : ''
}

export function getSellerDisputeLabel(status) {
  if (status === 'open' || status === 'seller_responded') return 'A dispute is open.'
  if (status === 'resolved_release') return 'The dispute was decided in your favour.'
  if (status === 'resolved_refund') {
    return "The dispute was decided in the buyer's favour; payout stays paused."
  }
  if (status === 'resolved_other') return 'The dispute is closed.'
  return null
}
