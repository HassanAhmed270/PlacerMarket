import { formatPakistanDateTime, pakistanDateTimeInputToIso } from './pakistanTime.js'

const STATUS_LABELS = Object.freeze({
  bag: 'Bag',
  order_placed: 'Order placed',
  seller_preparing: 'Seller preparing',
  reserved: 'Reserved',
  payment_pending: 'Payment pending',
  funded: 'Funded',
  handed_to_delivery: 'Handed to delivery',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  held: 'Payout held',
  completed: 'Completed',
  cancelled: 'Cancelled',
  refused_at_door: 'Refused at door',
  return_requested: 'Return requested',
  returned: 'Returned',
  refunded: 'Refunded',
  dispute_refund_required: 'Dispute refund required (manual)',
})

const ERROR_MESSAGES = Object.freeze({
  400: 'The request could not be accepted. Check the fields and try again.',
  401: 'Your Admin session has expired. Sign in again.',
  403: "Your account can't do this.",
  404: 'The requested record could not be found.',
  409: 'The record changed or is not eligible for this action.',
  422: 'The server could not process this request.',
  429: 'Too many requests, wait a moment.',
  503: 'The service is temporarily unavailable. Try again later.',
})

export function buildAdminOrderQuery({ status = '', before = '', limit = 20 } = {}) {
  const query = { limit }
  if (status) query.status = status
  if (before) query.before = before
  return query
}

export function validateHandoverForm({ courierPickupAt, handoverConfirmationNote, trackingNumber = '', fundedAt }, now = Date.now()) {
  const pickupIso = typeof courierPickupAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(courierPickupAt)
    ? pakistanDateTimeInputToIso(courierPickupAt)
    : courierPickupAt
  if (!pickupIso || !Number.isFinite(Date.parse(pickupIso))) {
    return 'Enter a valid courier pickup time.'
  }
  const pickupTime = Date.parse(pickupIso)
  const nowTime = typeof now === 'string' ? Date.parse(now) : now
  if (!Number.isFinite(nowTime) || pickupTime > nowTime) return 'Courier pickup time cannot be in the future.'
  const fundingTime = Date.parse(fundedAt)
  if (!fundedAt || !Number.isFinite(fundingTime)) return 'Order funding time is unavailable.'
  if (pickupTime < fundingTime) return 'Courier pickup time cannot be before the order was funded.'
  if (typeof handoverConfirmationNote !== 'string' ||
      handoverConfirmationNote.trim().length < 3 || handoverConfirmationNote.trim().length > 500) {
    return 'Handover note must be 3 to 500 characters.'
  }
  if (trackingNumber && (trackingNumber.trim().length < 1 || trackingNumber.trim().length > 100)) {
    return 'Tracking number must be 1 to 100 characters.'
  }
  return ''
}

export function validatePayoutForm({ payoutReference, note }) {
  if (typeof payoutReference !== 'string' ||
      payoutReference.trim().length < 3 || payoutReference.trim().length > 100) {
    return 'Payout reference must be 3 to 100 characters.'
  }
  if (typeof note !== 'string' || note.trim().length < 3 || note.trim().length > 500) {
    return 'Payout note must be 3 to 500 characters.'
  }
  return ''
}

export function validateExceptionResolutionNote(note) {
  return typeof note === 'string' && note.trim().length >= 3 && note.trim().length <= 500
    ? ''
    : 'Resolution note must be 3 to 500 characters.'
}

export function validateSellerApplicationDecision({ decision, reason = '', confirmed = false }) {
  if (!['approved', 'rejected'].includes(decision)) return 'Choose whether to approve or reject this application.'
  if (decision === 'rejected' && !reason.trim()) return 'A rejection reason is required.'
  if (decision === 'rejected' && reason.trim().length > 500) return 'The rejection reason must be 500 characters or fewer.'
  if (!confirmed) return 'Confirm this seller application decision before submitting.'
  return ''
}

export function validateIdentityVerification({ note, confirmed = false, authenticatorCode } = {}) {
  if (typeof note !== 'string' || note.trim().length < 3 || note.trim().length > 300) {
    return 'Verification note must be 3 to 300 characters.'
  }
  if (!confirmed) return "Confirm that you checked this seller's identity documents."
  if (typeof authenticatorCode !== 'string' || !/^\d{6}$/.test(authenticatorCode.trim())) {
    return 'Enter a valid six-digit authenticator code.'
  }
  return ''
}

export function normalizeDisputeResolutionAmount(amount) {
  if (typeof amount !== 'string') return null
  const trimmed = amount.trim()
  if (!/^(?:[1-9]\d*)(?:\.\d{1,2})?$/.test(trimmed)) return null
  const [whole, fraction = ''] = trimmed.split('.')
  return `${whole}.${fraction.padEnd(2, '0')}`
}

export function validateDisputeResolution({
  outcome,
  amount,
  reason,
  authenticatorCode,
  note,
} = {}) {
  if (!outcome) {
    if (typeof amount !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount.trim())) {
      return 'Enter 0 for full release or the full item price for a refund.'
    }
    if (note && (note.trim().length < 3 || note.trim().length > 500)) {
      return 'Resolution note must be 3 to 500 characters when provided.'
    }
    return ''
  }
  if (!['buyer_favor', 'seller_favor', 'split'].includes(outcome)) {
    return 'Choose an outcome for this dispute.'
  }
  if (outcome !== 'seller_favor') {
    if (!normalizeDisputeResolutionAmount(amount)) {
      return 'Enter a positive amount with no more than two decimal places.'
    }
  }
  if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 300) {
    return 'Reason must be 3 to 300 characters.'
  }
  if (typeof authenticatorCode !== 'string' || !authenticatorCode.trim()) {
    return 'Enter your authenticator code.'
  }
  return ''
}

export function adminErrorMessage(error) {
  const status = Number(error?.status)
  const serverMessage = error?.payload?.error
  if (status === 409 && typeof serverMessage === 'string' &&
      /refund the buyer first|closes automatically when the refund succeeds/i.test(serverMessage)) {
    return 'Refund the buyer first; this exception closes automatically when the refund succeeds.'
  }
  if (status === 409 && typeof serverMessage === 'string' &&
      /not failed|no longer failed|cannot be retried|after payout release/i.test(serverMessage)) {
    return serverMessage
  }
  if ([400, 403, 404, 409, 422].includes(status) &&
      typeof serverMessage === 'string' && serverMessage.trim()) {
    return serverMessage
  }
  return ERROR_MESSAGES[status] || 'The request could not be completed. Please try again.'
}

export function adminLoginErrorMessage(error) {
  const serverMessage = error?.payload?.error
  if (Number(error?.status) === 401 && typeof serverMessage === 'string' && serverMessage.trim()) {
    return serverMessage
  }
  return adminErrorMessage(error)
}

export function adminHandoverErrorMessage(error) {
  const serverMessage = error?.payload?.error
  if (Number(error?.status) === 409 && typeof serverMessage === 'string' &&
      /auto.?cancel|cancelled/i.test(serverMessage)) {
    return `The order was not reopened; an exception was recorded. Resolve it under Exceptions. ${serverMessage}`
  }
  return adminErrorMessage(error)
}

export function isRecordedHandoverConflict(error) {
  const serverMessage = error?.payload?.error
  return Number(error?.status) === 409 && typeof serverMessage === 'string' &&
    /auto.?cancel|cancelled/i.test(serverMessage)
}

export function formatAdminAmount(amount, currency) {
  if (typeof amount !== 'string') return 'Amount unavailable'
  return currency ? `${currency} ${amount}` : amount
}

export function maskAdminEmail(email) {
  if (typeof email !== 'string' || !email.trim()) return 'No email on file'
  const normalized = email.trim()
  const separator = normalized.lastIndexOf('@')
  if (separator < 1 || separator === normalized.length - 1) return '***'
  return `${normalized[0]}***${normalized.slice(separator)}`
}

export function maskAdminPhone(phone) {
  if (typeof phone !== 'string' || !phone.trim()) return 'Not provided'
  const normalized = phone.trim()
  const digits = normalized.replace(/\D/g, '')
  if (!digits) return 'Not provided'
  const hasCountryPrefix = normalized.startsWith('+')
  const prefixDigits = hasCountryPrefix && digits.length > 5 ? digits.slice(0, 2) : ''
  const suffix = digits.slice(-3)
  const hiddenCount = Math.max(3, digits.length - prefixDigits.length - suffix.length)
  return `${hasCountryPrefix ? '+' : ''}${prefixDigits}${'•'.repeat(hiddenCount)}${suffix}`
}

export function formatAdminDate(value, _options = {}) {
  return formatPakistanDateTime(value)
}

export function payoutReleaseMessage(hold, now = Date.now()) {
  const releaseTime = hold?.earliestReleaseAt
  if (!releaseTime || !Number.isFinite(Date.parse(releaseTime))) return 'Release timing is not available yet.'
  if (now < Date.parse(releaseTime)) return `Can be released after ${formatAdminDate(releaseTime)}.`
  return 'The payout hold windows have elapsed; payout can be released now.'
}

export function adminStatusLabel(status) {
  if (!status) return 'Unknown'
  return STATUS_LABELS[status] || status.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

export function deliveryCityActionLabel(active) {
  return active ? 'Deactivate' : 'Activate'
}

export function validateManualRefundReason(reason) {
  if (typeof reason !== 'string' || reason.trim().length < 20 || reason.trim().length > 1000) {
    return 'A reason between 20 and 1000 characters is required.'
  }
  return ''
}

export function buildManualRefundRequestPayload(reason, stepUpGrant) {
  return { reason: reason.trim(), stepUpGrant }
}

export function manualRefundAgeLabel(requestedAt, now = Date.now()) {
  const timestamp = Date.parse(requestedAt)
  if (!Number.isFinite(timestamp)) return '—'
  const elapsedMinutes = Math.max(0, Math.floor((now - timestamp) / 60000))
  const hours = Math.floor(elapsedMinutes / 60)
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h ago`
  if (hours > 0) return `${hours}h ${elapsedMinutes % 60}m ago`
  return `${elapsedMinutes}m ago`
}

export function manualRefundExpiryLabel(expiresAt, now = Date.now()) {
  const timestamp = Date.parse(expiresAt)
  if (!Number.isFinite(timestamp)) return 'Expiry unavailable'
  const remainingMinutes = Math.ceil((timestamp - now) / 60000)
  if (remainingMinutes <= 0) return 'Expired'
  const hours = Math.floor(remainingMinutes / 60)
  return hours > 0
    ? `Expires in ${hours}h ${remainingMinutes % 60}m`
    : `Expires in ${remainingMinutes}m`
}

export function canDecideManualRefund(refund, now = Date.now()) {
  const expiresAt = Date.parse(refund?.expiresAt)
  return refund?.status === 'requested' && refund.requestedByMe !== true &&
    Number.isFinite(expiresAt) && expiresAt > now
}

function amountToMinorUnits(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

function payoutRefundState(order) {
  if (order?.status === 'refunded') return 'refunded'
  if (!Array.isArray(order?.refunds)) return 'unknown'
  const succeededRefunds = order.refunds.filter((refund) => refund?.status === 'succeeded')
  if (!succeededRefunds.length) return 'not_refunded'

  const totalRefunded = succeededRefunds.reduce((total, refund) => {
    const amount = amountToMinorUnits(refund.amount)
    return amount === null ? null : total === null ? null : total + amount
  }, 0n)
  const orderTotal = amountToMinorUnits(order.amounts?.total)
  const itemPrice = amountToMinorUnits(order.amounts?.itemPrice)
  if (totalRefunded === null || orderTotal === null || itemPrice === null) return 'unknown'
  if (totalRefunded >= orderTotal) return 'refunded'
  if (totalRefunded >= itemPrice) return 'unknown'
  return 'not_refunded'
}

function hasOpenPayoutRefund(order) {
  if (!Array.isArray(order?.refunds)) return null
  return order.refunds.some((refund) => {
    if (typeof refund?.trigger !== 'string' || typeof refund?.status !== 'string') return true
    return (
      refund.trigger === 'manual_admin' &&
      ['requested', 'approved', 'pending', 'failed'].includes(refund.status)
    ) || (
      refund.trigger === 'dispute_admin' &&
      ['approved', 'pending', 'failed'].includes(refund.status)
    )
  })
}

export function orderActionEligibility(order, permissions = {}, now = Date.now()) {
  const cancelledAfterFunding = order?.status === 'cancelled' && Boolean(order?.fundedAt) && !order?.handedOverAt
  const handoverStatus = (
    order?.status === 'funded' && order?.reservation?.status === 'paid'
  ) || cancelledAfterFunding
  const handoverAllowed = Boolean(
    permissions.markHandover && handoverStatus &&
    order?.paymentStatus === 'succeeded' && !order?.handedOverAt &&
    order?.handoverDeadlineAt && !order?.hasUnresolvedException
  )
  const deliveredAllowed = Boolean(
    permissions.markDelivered &&
    ['handed_to_delivery', 'out_for_delivery'].includes(order?.status) &&
    order?.paymentStatus === 'succeeded' && order?.reservation?.status === 'paid' &&
    order?.handedOverAt && !order?.deliveredAt
  )
  const releaseTime = order?.payoutHold?.earliestReleaseAt
  const releaseDate = releaseTime ? Date.parse(releaseTime) : NaN
  const refundState = payoutRefundState(order)
  const openPayoutRefund = hasOpenPayoutRefund(order)
  const payoutAllowed = Boolean(
    permissions.releasePayout &&
    refundState === 'not_refunded' &&
    openPayoutRefund === false &&
    order?.status === 'held' &&
    order?.deliveredAt &&
    order?.reservation?.status === 'paid' &&
    order?.paymentStatus === 'succeeded' &&
    order?.payoutHold?.state === 'held' &&
    Number.isFinite(releaseDate) && now >= releaseDate &&
    order?.hasOpenDispute === false
  )
  let payoutHint = ''
  if (refundState === 'refunded') {
    payoutHint = 'This order was refunded, so no payout is due to the seller.'
  } else if (order?.status === 'cancelled') {
    payoutHint = 'This order was cancelled, so no payout is due.'
  } else if (Object.hasOwn(order || {}, 'deliveredAt') && !order.deliveredAt) {
    payoutHint = 'Delivery has not been recorded yet. Mark the order delivered first.'
  } else if (order?.hasOpenDispute || order?.payoutHold?.state === 'paused_for_dispute') {
    payoutHint = 'Payout release is paused while a dispute is open.'
  } else if (['released', 'force_released'].includes(order?.payoutHold?.state)) {
    const payoutStatus = order.latestPayout?.status
    const payoutStatusLabel = !order.latestPayout ? 'Not created'
      : payoutStatus === 'initiated' ? 'Initiated'
        : payoutStatus === 'paid' ? 'Paid'
          : payoutStatus === 'failed' ? 'Failed'
            : 'Unavailable'
    payoutHint = `Hold released. Payout status: ${payoutStatusLabel}`
  } else if (order?.deliveredAt && order?.hasOpenDispute === false &&
      releaseTime && Number.isFinite(releaseDate) && now < releaseDate) {
    payoutHint = `Can be released after ${formatAdminDate(releaseTime)}.`
  } else if (order?.status && order.status !== 'held') {
    payoutHint = `Payout is not in a releasable state (${adminStatusLabel(order.status)}).`
  } else if (order?.payoutHold?.state && order.payoutHold.state !== 'held') {
    payoutHint = `Payout is not in a releasable state (${adminStatusLabel(order.payoutHold.state)}).`
  }
  const payoutStatusLabel = refundState === 'refunded'
    ? 'Not payable - refunded'
    : order?.status === 'cancelled'
      ? 'Not payable - cancelled'
      : ['released', 'force_released'].includes(order?.payoutHold?.state) || order?.status === 'completed'
        ? 'Released'
        : order?.hasOpenDispute || order?.payoutHold?.state === 'paused_for_dispute'
          ? 'Paused - dispute open'
          : payoutAllowed
            ? 'Ready to release'
            : order?.payoutHold?.state === 'held'
              ? 'Payout held'
              : 'Payout unavailable'
  const payoutStatusTone = payoutStatusLabel === 'Ready to release' || payoutStatusLabel === 'Released'
    ? 'positive'
    : payoutStatusLabel.startsWith('Not payable') || payoutStatusLabel === 'Paused - dispute open'
      ? 'warning'
      : payoutStatusLabel === 'Payout held'
        ? 'held'
        : 'unknown'
  return {
    handover: { allowed: handoverAllowed, hint: handoverAllowed ? '' : 'Handover is available only for funded, paid orders not yet handed over.' },
    delivered: { allowed: deliveredAllowed, hint: deliveredAllowed ? '' : 'Mark delivered after a paid order has been handed to delivery.' },
    payout: {
      allowed: payoutAllowed,
      hint: payoutHint || (payoutAllowed ? '' : 'Payout release is not currently available.'),
      statusLabel: payoutStatusLabel,
      statusTone: payoutStatusTone,
      notPayable: refundState === 'refunded' || order?.status === 'cancelled',
    },
  }
}

export function localDateTimeToIsoWithOffset(value, _offsetMinutes) {
  return pakistanDateTimeInputToIso(value)
}

export function validateReturnDecisionForm({ decision, decisionNote, sellerAtFault = false }) {
  if (!['approve_refund', 'reject'].includes(decision)) {
    return 'Choose approve refund or reject.'
  }
  if (typeof decisionNote !== 'string' ||
      decisionNote.trim().length < 3 || decisionNote.trim().length > 300) {
    return 'Decision note must be 3 to 300 characters.'
  }
  if (typeof sellerAtFault !== 'boolean') {
    return 'Seller-at-fault must be a boolean.'
  }
  if (decision === 'reject' && sellerAtFault) {
    return 'Seller at fault can only be selected when approving a refund.'
  }
  return ''
}

export function returnDecisionSummary({ decision, sellerAtFault }) {
  if (decision === 'approve_refund') {
    const deliveryFee = sellerAtFault ? ' and the remaining delivery fee' : ''
    return `Approve refund: the buyer is refunded the remaining item price${deliveryFee}. Initiated payouts are failed; already-paid payouts are unchanged.`
  }
  if (decision === 'reject') {
    return 'Reject: no refund is issued and payout records are unchanged. A shared payout hold may be cleared if no other payout issue remains.'
  }
  return ''
}

const CHARGEBACK_AMOUNT_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/
const ZERO_CHARGEBACK_AMOUNT_PATTERN = /^0(?:\.0{1,2})?$/

export function isValidPositiveChargebackAmount(amount) {
  if (typeof amount !== 'string') return false
  const value = amount.trim()
  return CHARGEBACK_AMOUNT_PATTERN.test(value) && !ZERO_CHARGEBACK_AMOUNT_PATTERN.test(value)
}

export function validateChargebackRecordForm({ amount, reference, note }) {
  if (!isValidPositiveChargebackAmount(amount)) {
    return 'Enter a valid chargeback amount greater than zero.'
  }
  if (typeof reference !== 'string' ||
      reference.trim().length < 3 || reference.trim().length > 100) {
    return 'Reference must be 3 to 100 characters.'
  }
  if (typeof note !== 'string' ||
      note.trim().length < 3 || note.trim().length > 300) {
    return 'Note must be 3 to 300 characters.'
  }
  return ''
}

export function validateChargebackResolveForm({ outcome, resolutionNote }) {
  if (!['won', 'lost'].includes(outcome)) {
    return 'Choose won or lost.'
  }
  if (typeof resolutionNote !== 'string' ||
      resolutionNote.trim().length < 3 || resolutionNote.trim().length > 300) {
    return 'Resolution note must be 3 to 300 characters.'
  }
  return ''
}

export function deliveryOutcomeEligibility(order) {
  return ['handed_to_delivery', 'out_for_delivery'].includes(order?.status) &&
    order?.reservation?.status === 'paid' && Boolean(order?.handedOverAt) &&
    order?.deliveredAt === null
}

export function deliveryLostEligibility(order) {
  return deliveryOutcomeEligibility(order) && order?.hasOpenDispute === false
}

export function returnStatusLabel(status) {
  const labels = Object.freeze({
    requested: 'Requested',
    seller_responded: 'Seller responded',
    approved: 'Approved',
    rejected: 'Rejected',
  })
  return typeof status === 'string' && labels[status] ? labels[status] : 'Status unavailable'
}

export function chargebackStatusLabel(status) {
  const labels = Object.freeze({
    open: 'Open',
    won: 'Won',
    lost: 'Lost',
  })
  return typeof status === 'string' && labels[status] ? labels[status] : 'Status unavailable'
}

export function canResolveDispute(canResolve, unresolved) {
  return canResolve !== false && unresolved
}
