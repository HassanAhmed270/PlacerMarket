import { pakistanToday } from './pakistanTime.js'

const PAYOUT_STATUS_LABELS = Object.freeze({
  initiated: 'Payout being prepared',
  paid: 'Paid',
  failed: 'Payout could not be completed. Our team will retry it.',
})

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const COMMISSION_ERROR = 'Enter a percentage from 0 to 100 with at most 2 decimal places.'
const PAYOUT_METHOD_LABELS = Object.freeze({
  bank: 'Bank transfer',
  easypaisa: 'Easypaisa',
  jazzcash: 'JazzCash',
})

function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function dateDaysBefore(value, days) {
  const date = new Date(`${value}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() - days)
  return date.toISOString().slice(0, 10)
}

export function formatPkr(amount) {
  if (typeof amount !== 'string') return '—'
  const match = /^(-?)(\d+)(\.\d+)?$/.exec(amount.trim())
  if (!match) return '—'
  const whole = match[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `PKR ${match[1]}${whole}${match[3] || ''}`
}

function toMinorUnits(amount) {
  if (typeof amount !== 'string') {
    throw new TypeError('Sales report amounts must be valid decimal strings with at most two decimal places.')
  }
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim())
  if (!match) {
    throw new TypeError('Sales report amounts must be valid decimal strings with at most two decimal places.')
  }
  const minorUnits = BigInt(match[2]) * 100n + BigInt((match[3] || '').padEnd(2, '0'))
  return match[1] ? -minorUnits : minorUnits
}

export function netSalesAmount(grossItemSales, refundsTotal) {
  const netMinorUnits = toMinorUnits(grossItemSales) - toMinorUnits(refundsTotal)
  const sign = netMinorUnits < 0n ? '-' : ''
  const absoluteAmount = netMinorUnits < 0n ? -netMinorUnits : netMinorUnits
  return `${sign}${absoluteAmount / 100n}.${(absoluteAmount % 100n).toString().padStart(2, '0')}`
}

export function payoutMethodLabel(method) {
  return Object.hasOwn(PAYOUT_METHOD_LABELS, method) ? PAYOUT_METHOD_LABELS[method] : 'Method unavailable'
}

export function payoutMaskedLabel(details = {}) {
  const { method, last4, configured, needsUpdate } = details || {}
  const methodLabel = payoutMethodLabel(method)
  if (needsUpdate) return `${methodLabel} · payout details need updating`
  if (configured && typeof last4 === 'string' && /^\d{4}$/.test(last4)) {
    return `${methodLabel} · ending in ${last4}`
  }
  return `${methodLabel} · payout details not configured`
}

export function payoutOrderLabel(orderRef) {
  if (typeof orderRef !== 'string' || !orderRef.trim()) return 'Order reference unavailable'
  const compact = orderRef.trim().replace(/-/g, '')
  return `Order #${compact.slice(-8).toUpperCase()}`
}

export function payoutShortId(id) {
  if (typeof id !== 'string' || !id.trim()) return 'Payout ID unavailable'
  return id.trim().replace(/-/g, '').slice(-8).toUpperCase()
}

export function payoutAgeLabel(initiatedAt, now = new Date()) {
  const initiatedTime = new Date(initiatedAt).getTime()
  const nowTime = new Date(now).getTime()
  if (!Number.isFinite(initiatedTime) || !Number.isFinite(nowTime)) return 'Age unavailable'
  const days = Math.max(0, Math.floor((nowTime - initiatedTime) / 86400000))
  if (days === 0) return 'Today'
  return `${days} day${days === 1 ? '' : 's'}`
}

export function salesReportPeriodRange(period, today = pakistanToday(), customRange = {}) {
  if (!isValidDate(today)) throw new TypeError('The Pakistan business date is invalid.')
  if (period === 'today') return { from: today, to: today }
  if (period === 'last7') return { from: dateDaysBefore(today, 6), to: today }
  if (period === 'thisMonth') return { from: `${today.slice(0, 7)}-01`, to: today }
  if (period === 'custom') {
    return {
      from: typeof customRange.from === 'string' ? customRange.from : '',
      to: typeof customRange.to === 'string' ? customRange.to : '',
    }
  }
  throw new TypeError('Choose a sales report period.')
}

export function validatePayoutProofFile(file) {
  if (!file) return 'Choose a transfer screenshot.'
  if (file.size > 5 * 1024 * 1024) return 'Transfer screenshot must be 5 MB or smaller.'
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    return 'Choose a JPEG, PNG, or WebP image.'
  }
  return ''
}

export function payoutStatusLabel(status) {
  return Object.hasOwn(PAYOUT_STATUS_LABELS, status)
    ? PAYOUT_STATUS_LABELS[status]
    : 'Payout status unavailable'
}

export function canApprove(input = {}) {
  const { payout, currentAdminId } = input || {}
  return Boolean(
    payout?.requiresApproval === true &&
    payout.status === 'initiated' &&
    !payout.approvedBy &&
    currentAdminId &&
    payout.initiatedBy &&
    currentAdminId !== payout.initiatedBy
  )
}

export function canMarkPaid(input = {}) {
  const { payout } = input || {}
  return Boolean(
    payout?.status === 'initiated' &&
    (!payout.requiresApproval || Boolean(payout.approvedBy))
  )
}

export function canRetry(input = {}) {
  const { payout } = input || {}
  return payout?.status === 'failed'
}

export function canMarkFailed(input = {}) {
  const { payout } = input || {}
  return payout?.status === 'initiated'
}

export function validatePaidForm(input = {}) {
  const {
    method,
    transferReference,
    paidOn,
    today = pakistanToday(),
  } = input || {}
  if (!['bank', 'easypaisa', 'jazzcash'].includes(method)) {
    return 'Choose bank, Easypaisa, or JazzCash.'
  }
  if (typeof transferReference !== 'string' ||
      transferReference.trim().length < 6 || transferReference.trim().length > 100) {
    return 'Transfer reference must be 6 to 100 characters.'
  }
  if (!isValidDate(paidOn)) return 'Enter a valid paid-on date.'
  if (!isValidDate(today)) return 'Today’s date is unavailable.'
  if (paidOn > today) return 'Paid-on date cannot be in the future.'
  if (paidOn < dateDaysBefore(today, 90)) return 'Paid-on date cannot be older than 90 days.'
  return ''
}

export function validateFailedForm(input = {}) {
  const { reason } = input || {}
  if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 300) {
    return 'Failure reason must be 3 to 300 characters.'
  }
  return ''
}

export function validateHeldDecision(input = {}) {
  const { decision, note } = input || {}
  if (!['release', 'keep_held'].includes(decision)) {
    return 'Choose Release or Keep held.'
  }
  if (typeof note !== 'string' || note.trim().length < 3 || note.trim().length > 300) {
    return 'A note between 3 and 300 characters is required.'
  }
  return ''
}

export function validateExportFilters(input = {}) {
  const { status = '', from = '', to = '' } = input || {}
  if (status && !['initiated', 'paid', 'failed'].includes(status)) {
    return 'Choose a valid payout status.'
  }
  if (from && !isValidDate(from)) return 'Enter a valid start date.'
  if (to && !isValidDate(to)) return 'Enter a valid end date.'
  if (from && to && from > to) return 'Start date cannot be after end date.'
  return ''
}

export function validateCommissionPercent(text) {
  if (typeof text !== 'string') return COMMISSION_ERROR
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim())
  if (!match) return COMMISSION_ERROR

  const whole = match[1].replace(/^0+(?=\d)/, '')
  const fraction = match[2] || ''
  if (whole.length > 3 || (whole.length === 3 && whole > '100') ||
      (whole === '100' && /[1-9]/.test(fraction))) {
    return COMMISSION_ERROR
  }
  return ''
}
