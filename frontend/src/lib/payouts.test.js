import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canApprove,
  canMarkFailed,
  canMarkPaid,
  canRetry,
  formatPkr,
  netSalesAmount,
  payoutAgeLabel,
  payoutMaskedLabel,
  payoutMethodLabel,
  payoutOrderLabel,
  payoutShortId,
  payoutStatusLabel,
  salesReportPeriodRange,
  validateCommissionPercent,
  validateExportFilters,
  validateFailedForm,
  validateHeldDecision,
  validatePaidForm,
  validatePayoutProofFile,
} from './payouts.js'
import { pakistanToday } from './pakistanTime.js'

test('FR-48: formatPkr groups string amounts without numeric conversion and is null-safe', () => {
  assert.equal(formatPkr('1187.97'), 'PKR 1,187.97')
  assert.equal(formatPkr('-12345'), 'PKR -12,345')
  assert.equal(formatPkr(null), '—')
  assert.equal(formatPkr(undefined), '—')
  assert.equal(formatPkr(1187.97), '—')
})

test('FR-48: sales report periods use Pakistan business dates and fixed calendar boundaries', () => {
  assert.deepEqual(salesReportPeriodRange('today', '2026-12-25'), {
    from: '2026-12-25',
    to: '2026-12-25',
  })
  assert.deepEqual(salesReportPeriodRange('last7', '2026-01-03'), {
    from: '2025-12-28',
    to: '2026-01-03',
  })
  assert.deepEqual(salesReportPeriodRange('thisMonth', '2026-02-01'), {
    from: '2026-02-01',
    to: '2026-02-01',
  })
  assert.deepEqual(salesReportPeriodRange('custom', '2026-12-25', {
    from: '2026-12-01',
    to: '2026-12-25',
  }), { from: '2026-12-01', to: '2026-12-25' })
  assert.throws(() => salesReportPeriodRange('unknown', '2026-12-25'), /Choose a sales report period/)
})

test('FR-48: net sales card value subtracts refunds from gross item sales exactly', () => {
  assert.equal(netSalesAmount('3000.00', '150.00'), '2850.00')
  assert.equal(formatPkr(netSalesAmount('3000.00', '150.00')), 'PKR 2,850.00')
  assert.equal(netSalesAmount('150.2', '150.25'), '-0.05')
  assert.throws(() => netSalesAmount('invalid', '2.00'), /decimal strings/)
})

test('FR-48: ready-to-pay ids and age labels are short and null-safe', () => {
  assert.equal(payoutShortId('12345678-1234-1234-1234-123456789abc'), '56789ABC')
  assert.equal(payoutShortId(null), 'Payout ID unavailable')
  assert.equal(payoutAgeLabel('2026-12-23T10:00:00Z', new Date('2026-12-25T12:00:00Z')), '2 days')
  assert.equal(payoutAgeLabel('2026-12-24T12:00:00Z', new Date('2026-12-25T12:00:00Z')), '1 day')
  assert.equal(payoutAgeLabel('2026-12-25T12:00:00Z', new Date('2026-12-25T12:00:00Z')), 'Today')
  assert.equal(payoutAgeLabel('invalid', new Date('2026-12-25T12:00:00Z')), 'Age unavailable')
})

test('FR-48: payout status labels cover initiated, paid, failed, and unknown statuses', () => {
  assert.equal(payoutStatusLabel('initiated'), 'Payout being prepared')
  assert.equal(payoutStatusLabel('paid'), 'Paid')
  assert.equal(payoutStatusLabel('failed'), 'Payout could not be completed. Our team will retry it.')
  assert.equal(payoutStatusLabel(null), 'Payout status unavailable')
  assert.equal(payoutStatusLabel('constructor'), 'Payout status unavailable')
})

test('FR-48: seller payout labels and proof file validation are safe for incomplete data', () => {
  assert.equal(payoutMethodLabel('bank'), 'Bank transfer')
  assert.equal(payoutMethodLabel('unknown'), 'Method unavailable')
  assert.equal(payoutMaskedLabel({ method: 'bank', last4: '0001', configured: true }), 'Bank transfer · ending in 0001')
  assert.equal(payoutMaskedLabel({ method: 'bank', needsUpdate: true }), 'Bank transfer · payout details need updating')
  assert.equal(payoutMaskedLabel({}), 'Method unavailable · payout details not configured')
  assert.equal(payoutOrderLabel('order-12345678'), 'Order #12345678')
  assert.equal(payoutOrderLabel(null), 'Order reference unavailable')
  assert.equal(validatePayoutProofFile({ size: 5 * 1024 * 1024, type: 'image/png' }), '')
  assert.match(validatePayoutProofFile({ size: 5 * 1024 * 1024 + 1, type: 'image/png' }), /5 MB/)
  assert.match(validatePayoutProofFile({ size: 10, type: 'image/svg+xml' }), /JPEG, PNG, or WebP/)
  assert.match(validatePayoutProofFile(null), /Choose/)
})

test('FR-48: payout action helpers enforce approval, payment, and retry eligibility', () => {
  const approvalRequired = {
    status: 'initiated',
    requiresApproval: true,
    approvedBy: null,
    initiatedBy: 'admin-1',
  }
  assert.equal(canApprove({ payout: approvalRequired, currentAdminId: 'admin-2' }), true)
  assert.equal(canApprove({ payout: approvalRequired, currentAdminId: 'admin-1' }), false)
  assert.equal(canApprove({ payout: { ...approvalRequired, approvedBy: 'admin-2' }, currentAdminId: 'admin-3' }), false)
  assert.equal(canApprove({ payout: { ...approvalRequired, status: 'paid' }, currentAdminId: 'admin-2' }), false)
  assert.equal(canApprove({ payout: { ...approvalRequired, requiresApproval: false }, currentAdminId: 'admin-2' }), false)
  assert.equal(canApprove({ payout: approvalRequired }), false)

  assert.equal(canMarkPaid({ payout: { status: 'initiated', requiresApproval: false } }), true)
  assert.equal(canMarkPaid({ payout: { status: 'initiated', requiresApproval: true, approvedBy: 'admin-2' } }), true)
  assert.equal(canMarkPaid({ payout: { status: 'initiated', requiresApproval: true, approvedBy: null } }), false)
  assert.equal(canMarkPaid({ payout: { status: 'failed' } }), false)
  assert.equal(canMarkFailed({ payout: { status: 'initiated' } }), true)
  assert.equal(canMarkFailed({ payout: { status: 'paid' } }), false)
  assert.equal(canRetry({ payout: { status: 'failed' } }), true)
  assert.equal(canRetry({ payout: { status: 'initiated' } }), false)
})

test('FR-48: paid form validates method, reference, real date, and the 90-day window', () => {
  const valid = {
    method: 'bank',
    transferReference: 'BANK-123',
    paidOn: '2026-11-16',
    today: '2026-11-16',
  }
  assert.equal(validatePaidForm(valid), '')
  assert.match(validatePaidForm({ ...valid, method: 'cash' }), /Choose/)
  assert.match(validatePaidForm({ ...valid, transferReference: 'short' }), /reference/)
  assert.match(validatePaidForm({ ...valid, paidOn: '2026-02-30' }), /valid paid-on date/)
  assert.match(validatePaidForm({ ...valid, paidOn: '2026-11-17' }), /future/)
  assert.equal(validatePaidForm({ ...valid, paidOn: '2026-08-18' }), '')
  assert.match(validatePaidForm({ ...valid, paidOn: '2026-08-17' }), /older than 90 days/)
})

test('FR-79g: payout paid-on default and max use the Pakistan date', () => {
  assert.equal(pakistanToday(new Date('2026-11-26T19:30:00Z')), '2026-11-27')
  assert.equal(validatePaidForm({
    method: 'bank',
    transferReference: 'BANK-123',
    paidOn: '2026-11-27',
    today: pakistanToday(new Date('2026-11-26T19:30:00Z')),
  }), '')
})

test('FR-48: failure and held-funds forms enforce their note requirements', () => {
  assert.match(validateFailedForm(null), /3 to 300/)
  assert.match(validateFailedForm({ reason: '  x  ' }), /3 to 300/)
  assert.equal(validateFailedForm({ reason: 'Transfer returned' }), '')
  assert.match(validateHeldDecision({ decision: 'release' }), /note/)
  assert.equal(validateHeldDecision({ decision: 'release', note: 'Identity verified; release funds' }), '')
  assert.match(validateHeldDecision({ decision: 'keep_held', note: 'x' }), /3 and 300/)
  assert.equal(validateHeldDecision({ decision: 'keep_held', note: 'Reviewed; keep held' }), '')
  assert.match(validateHeldDecision({ decision: 'forfeit', note: 'No' }), /Release or Keep held/)
  assert.match(validateHeldDecision(null), /Release or Keep held/)
})

test('FR-48: export filters validate statuses and ordered calendar dates', () => {
  assert.equal(validateExportFilters(null), '')
  assert.equal(validateExportFilters({}), '')
  assert.equal(validateExportFilters({ status: 'paid', from: '2026-11-01', to: '2026-11-16' }), '')
  assert.match(validateExportFilters({ status: 'unknown' }), /valid payout status/)
  assert.match(validateExportFilters({ from: '2026-02-30' }), /start date/)
  assert.match(validateExportFilters({ to: '2026-02-30' }), /end date/)
  assert.match(validateExportFilters({ from: '2026-11-17', to: '2026-11-16' }), /after/)
})

test('FR-58: commission percent validation uses strings for the 0–100 range', () => {
  for (const value of ['0', '0.00', '12.5', '100', '100.00']) {
    assert.equal(validateCommissionPercent(value), '')
  }
  for (const value of ['', '100.01', '101', '-1', '1.234', 'abc', 5]) {
    assert.notEqual(validateCommissionPercent(value), '')
  }
})
