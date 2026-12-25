import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import {
  adminErrorMessage,
  adminHandoverErrorMessage,
  adminLoginErrorMessage,
  adminStatusLabel,
  buildAdminOrderQuery,
  buildManualRefundRequestPayload,
  canDecideManualRefund,
  deliveryCityActionLabel,
  formatAdminAmount,
  formatAdminDate,
  maskAdminEmail,
  maskAdminPhone,
  manualRefundAgeLabel,
  manualRefundExpiryLabel,
  localDateTimeToIsoWithOffset,
  orderActionEligibility,
  payoutReleaseMessage,
  isRecordedHandoverConflict,
  validateDisputeResolution,
  normalizeDisputeResolutionAmount,
  validateExceptionResolutionNote,
  validateHandoverForm,
  validateManualRefundReason,
  validatePayoutForm,
  validateReturnDecisionForm,
  returnDecisionSummary,
  isValidPositiveChargebackAmount,
  validateChargebackRecordForm,
  validateChargebackResolveForm,
  deliveryOutcomeEligibility,
  deliveryLostEligibility,
  returnStatusLabel,
  chargebackStatusLabel,
  canResolveDispute,
  validateSellerApplicationDecision,
  validateIdentityVerification,
} from './admin.js'

test('FR-53: seller application decisions require confirmation and rejection reason', () => {
  assert.match(validateSellerApplicationDecision({ decision: 'approved' }), /Confirm/)
  assert.equal(validateSellerApplicationDecision({ decision: 'approved', confirmed: true }), '')
  assert.match(validateSellerApplicationDecision({ decision: 'rejected', confirmed: true }), /reason is required/)
  assert.equal(validateSellerApplicationDecision({ decision: 'rejected', reason: 'Missing details', confirmed: true }), '')
  assert.match(validateSellerApplicationDecision({ decision: 'rejected', reason: 'x'.repeat(501), confirmed: true }), /500 characters/)
})

test('FR-66: identity verification validates its note, confirmation, and authenticator code locally', () => {
  assert.match(validateIdentityVerification({ note: 'ok', confirmed: true, authenticatorCode: '123456' }), /3 to 300/)
  assert.match(validateIdentityVerification({ note: 'x'.repeat(301), confirmed: true, authenticatorCode: '123456' }), /3 to 300/)
  assert.match(validateIdentityVerification({ note: 'Identity checked', authenticatorCode: '123456' }), /Confirm/)
  assert.match(validateIdentityVerification({ note: 'Identity checked', confirmed: true, authenticatorCode: '12345x' }), /six-digit/)
  assert.equal(validateIdentityVerification({
    note: ' Identity checked ',
    confirmed: true,
    authenticatorCode: '123456',
  }), '')
})

test('Stage 6.4: return and chargeback operations validate the backend forms', () => {
  assert.equal(validateReturnDecisionForm({ decision: 'approve_refund', decisionNote: 'Approved after evidence review', sellerAtFault: true }), '')
  assert.match(validateReturnDecisionForm({ decision: 'reject', decisionNote: 'Rejected after review', sellerAtFault: true }), /only/)
  assert.match(validateReturnDecisionForm({ decision: 'approve_refund', decisionNote: 'x', sellerAtFault: false }), /3 to 300/)
  assert.equal(validateChargebackRecordForm({ amount: '1250.50', reference: 'CB-123', note: 'Card chargeback recorded' }), '')
  assert.match(validateChargebackRecordForm({ amount: '0', reference: 'CB-123', note: 'Card chargeback recorded' }), /greater than zero/)
  assert.equal(validateChargebackResolveForm({ outcome: 'won', resolutionNote: 'Issuer confirmed the seller position' }), '')
  assert.match(validateChargebackResolveForm({ outcome: 'other', resolutionNote: 'Invalid outcome' }), /Choose/)
  assert.equal(returnStatusLabel('seller_responded'), 'Seller responded')
  assert.equal(returnStatusLabel('unknown'), 'Status unavailable')
  assert.equal(chargebackStatusLabel('open'), 'Open')
  assert.equal(chargebackStatusLabel('unknown'), 'Status unavailable')
})

test('Stage 6.4: Moderator dispute view never allows resolution', () => {
  assert.equal(canResolveDispute(true, true), true)
  assert.equal(canResolveDispute(false, true), false)
  assert.equal(canResolveDispute(false, false), false)
})

test('Stage 6.4b: return decision summaries describe refund and payout outcomes', () => {
  const cases = [
    { input: { decision: '', sellerAtFault: false }, expected: '' },
    {
      input: { decision: 'reject', sellerAtFault: false },
      expected: 'Reject: no refund is issued and payout records are unchanged. A shared payout hold may be cleared if no other payout issue remains.',
    },
    {
      input: { decision: 'approve_refund', sellerAtFault: false },
      expected: 'Approve refund: the buyer is refunded the remaining item price. Initiated payouts are failed; already-paid payouts are unchanged.',
    },
    {
      input: { decision: 'approve_refund', sellerAtFault: true },
      expected: 'Approve refund: the buyer is refunded the remaining item price and the remaining delivery fee. Initiated payouts are failed; already-paid payouts are unchanged.',
    },
  ]

  for (const { input, expected } of cases) {
    assert.equal(returnDecisionSummary(input), expected)
  }
  assert.doesNotMatch(returnDecisionSummary(cases[2].input), /delivery fee/i)
  assert.match(returnDecisionSummary(cases[3].input), /delivery fee/i)
})

test('Stage 6.4b: chargeback amounts reject zero spellings and accept positive decimals', () => {
  for (const amount of ['0', '0.0', '0.00']) {
    assert.equal(isValidPositiveChargebackAmount(amount), false)
    assert.match(
      validateChargebackRecordForm({ amount, reference: 'CB-123', note: 'Chargeback recorded' }),
      /greater than zero/
    )
  }
  for (const amount of ['0.01', '10.50']) {
    assert.equal(isValidPositiveChargebackAmount(amount), true)
    assert.equal(validateChargebackRecordForm({
      amount,
      reference: 'CB-123',
      note: 'Chargeback recorded',
    }), '')
  }
})

test('Stage 6.4: delivery outcome eligibility follows handed-out statuses only', () => {
  const deliveredOrder = {
    reservation: { status: 'paid' },
    handedOverAt: '2026-11-24T09:00:00Z',
    deliveredAt: null,
    hasOpenDispute: false,
  }
  assert.equal(deliveryOutcomeEligibility({ ...deliveredOrder, status: 'handed_to_delivery' }), true)
  assert.equal(deliveryOutcomeEligibility({ ...deliveredOrder, status: 'out_for_delivery' }), true)
  assert.equal(deliveryOutcomeEligibility({
    ...deliveredOrder,
    status: 'handed_to_delivery',
    reservation: { status: 'cancelled' },
  }), false)
  assert.equal(deliveryOutcomeEligibility({
    ...deliveredOrder,
    status: 'handed_to_delivery',
    handedOverAt: null,
  }), false)
  assert.equal(deliveryOutcomeEligibility({
    ...deliveredOrder,
    status: 'delivered',
    deliveredAt: '2026-11-24T10:00:00Z',
  }), false)
  assert.equal(deliveryOutcomeEligibility({ ...deliveredOrder, status: 'funded' }), false)
  assert.equal(deliveryLostEligibility({ ...deliveredOrder, status: 'handed_to_delivery' }), true)
  assert.equal(deliveryLostEligibility({
    ...deliveredOrder,
    status: 'handed_to_delivery',
    hasOpenDispute: true,
  }), false)
})

test('FR-72: handover form rejects future times, empty notes, and notes over 500 characters', () => {
  const now = Date.parse('2026-11-07T10:00:00.000Z')
  const base = {
    courierPickupAt: '2026-11-07T09:00:00.000Z',
    handoverConfirmationNote: 'Courier picked up the parcel',
    fundedAt: '2026-11-07T08:00:00.000Z',
  }
  assert.match(validateHandoverForm({ ...base, courierPickupAt: '2026-11-07T11:00:00.000Z' }, now), /future/)
  assert.match(validateHandoverForm({ ...base, handoverConfirmationNote: '' }, now), /3 to 500/)
  assert.match(validateHandoverForm({ ...base, handoverConfirmationNote: 'x'.repeat(501) }, now), /3 to 500/)
  assert.equal(validateHandoverForm(base, now), '')
})

test('FR-79g: handover datetime-local validation is identical in browser timezones', () => {
  const script = `
    import('./src/lib/admin.js').then(({ validateHandoverForm }) => {
      const fundedAt = '2026-12-19T01:52:00.000Z'
      const now = Date.parse('2026-12-19T02:05:00.000Z')
      const note = 'Courier collected the parcel'
      const cases = [
        validateHandoverForm({ courierPickupAt: '2026-12-19T06:58', handoverConfirmationNote: note, fundedAt }, now),
        validateHandoverForm({ courierPickupAt: '2026-12-19T07:06', handoverConfirmationNote: note, fundedAt }, now),
        validateHandoverForm({ courierPickupAt: '2026-12-19T06:51', handoverConfirmationNote: note, fundedAt }, now),
        validateHandoverForm({ courierPickupAt: '2026-12-19T24:00', handoverConfirmationNote: note, fundedAt }, now),
      ]
      process.stdout.write(JSON.stringify(cases))
    })
  `
  const results = ['America/Los_Angeles', 'Asia/Karachi'].map((timezone) => {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: new URL('../../', import.meta.url),
      env: { ...process.env, TZ: timezone },
      encoding: 'utf8',
    })
    assert.equal(child.status, 0, child.stderr)
    return JSON.parse(child.stdout)
  })
  assert.deepEqual(results[0], results[1])
  assert.deepEqual(results[0], ['', 'Courier pickup time cannot be in the future.', 'Courier pickup time cannot be before the order was funded.', 'Enter a valid courier pickup time.'])
})

test('FR-65: payout reference and note enforce backend length limits', () => {
  assert.match(validatePayoutForm({ payoutReference: 'ab', note: 'Valid payout note' }), /reference/)
  assert.match(validatePayoutForm({ payoutReference: 'Valid reference', note: 'x'.repeat(501) }), /note/)
  assert.equal(validatePayoutForm({ payoutReference: 'Valid reference', note: 'Manual transfer recorded' }), '')
})

test('FR-72e: exception resolution requires a trimmed 3 to 500 character note', () => {
  assert.match(validateExceptionResolutionNote('  '), /3 to 500/)
  assert.match(validateExceptionResolutionNote('x'.repeat(501)), /3 to 500/)
  assert.equal(validateExceptionResolutionNote('  Resolved with the courier  '), '')
})

test('FR-45, FR-69: refund-first exception conflicts map to a plain automatic-resolution message', () => {
  assert.equal(
    adminErrorMessage({
      status: 409,
      payload: { error: 'Refund the buyer first; this exception closes automatically when the refund succeeds.' },
    }),
    'Refund the buyer first; this exception closes automatically when the refund succeeds.'
  )
})

test('Admin error mapping covers the API statuses and preserves 409/422 server messages', () => {
  const statuses = [400, 401, 403, 404, 409, 422, 429, 503]
  for (const status of statuses) {
    assert.ok(adminErrorMessage({ status }).length > 0)
  }
  assert.equal(adminErrorMessage({ status: 409, payload: { error: 'Order changed on the server.' } }), 'Order changed on the server.')
  assert.equal(adminErrorMessage({ status: 409, payload: { error: 'This refund is no longer failed and cannot be retried.' } }), 'This refund is no longer failed and cannot be retried.')
  assert.equal(adminErrorMessage({ status: 400, payload: { error: 'A reason between 20 and 1000 characters is required.' } }), 'A reason between 20 and 1000 characters is required.')
  assert.equal(adminErrorMessage({ status: 403, payload: { error: 'Authenticator verification failed.' } }), 'Authenticator verification failed.')
  assert.equal(adminErrorMessage({ status: 422, payload: { error: 'The note is invalid.' } }), 'The note is invalid.')
  assert.equal(adminErrorMessage({ status: 429 }), 'Too many requests, wait a moment.')
  assert.equal(adminLoginErrorMessage({ status: 401, payload: { error: 'Email or password is incorrect.' } }), 'Email or password is incorrect.')
  assert.equal(isRecordedHandoverConflict({ status: 409, payload: { error: 'The order was cancelled and refunded.' } }), true)
  assert.match(
    adminHandoverErrorMessage({ status: 409, payload: { error: 'The order was cancelled and refunded; it will not be reopened. An exception was recorded.' } }),
    /not reopened; an exception was recorded\. Resolve it under Exceptions/
  )
})

test('FR-68: order list query builder includes status and cursor without empty values', () => {
  assert.deepEqual(buildAdminOrderQuery(), { limit: 20 })
  assert.deepEqual(buildAdminOrderQuery({ status: 'funded', before: 'order-cursor' }), {
    limit: 20,
    status: 'funded',
    before: 'order-cursor',
  })
})

test('Admin helpers format server decimal strings and dates without money arithmetic', () => {
  assert.equal(formatAdminAmount('1200.50', 'PKR'), 'PKR 1200.50')
  assert.equal(formatAdminAmount('1200.50'), '1200.50')
  assert.equal(formatAdminDate('2026-11-07T10:00:00.000Z', { timeZone: 'UTC' }), '7 Nov 2026, 3:00 PM PKT')
  assert.equal(formatAdminDate('invalid'), '—')
  assert.equal(adminStatusLabel('handed_to_delivery'), 'Handed to delivery')
  assert.equal(adminStatusLabel('dispute_refund_required'), 'Dispute refund required (manual)')
})

test('Admin contact masking hides email local parts and all but limited phone digits', () => {
  assert.equal(maskAdminEmail('alice@example.com'), 'a***@example.com')
  assert.equal(maskAdminEmail('not-an-email'), '***')
  assert.equal(maskAdminEmail(null), 'No email on file')
  assert.equal(maskAdminPhone('+923001234567'), '+92•••••••567')
  assert.equal(maskAdminPhone('03001234567'), '••••••••567')
  assert.equal(maskAdminPhone(null), 'Not provided')
})

test('FR-86: delivery city toggle labels describe the next action', () => {
  assert.equal(deliveryCityActionLabel(true), 'Deactivate')
  assert.equal(deliveryCityActionLabel(false), 'Activate')
})

test('FR-79g: courier pickup submit uses the Pakistan offset', () => {
  assert.equal(localDateTimeToIsoWithOffset('2026-11-26T15:45', -480), '2026-11-26T15:45:00+05:00')
})

test('FR-69: manual refund helpers keep the request full-balance and prevent requester decisions', () => {
  const reason = 'Customer service reviewed the delivery issue.'
  assert.equal(validateManualRefundReason('too short'), 'A reason between 20 and 1000 characters is required.')
  assert.equal(validateManualRefundReason(reason), '')
  assert.deepEqual(buildManualRefundRequestPayload(` ${reason} `, 'one-use-grant'), {
    reason,
    stepUpGrant: 'one-use-grant',
  })
  assert.equal(Object.hasOwn(buildManualRefundRequestPayload(reason, 'grant'), 'amount'), false)
  const now = Date.parse('2026-11-08T12:00:00.000Z')
  const pending = { status: 'requested', requestedByMe: false, expiresAt: '2026-11-10T12:00:00.000Z' }
  assert.equal(canDecideManualRefund({ ...pending, requestedByMe: true }, now), false)
  assert.equal(canDecideManualRefund(pending, now), true)
  assert.equal(canDecideManualRefund({ ...pending, expiresAt: '2026-11-08T11:59:00.000Z' }, now), false)
  assert.equal(canDecideManualRefund({ ...pending, status: 'approved' }, now), false)
})

test('FR-69: manual refund age and expiry labels follow the 48-hour request window', () => {
  const now = Date.parse('2026-11-08T12:00:00.000Z')
  assert.equal(manualRefundAgeLabel('2026-11-08T10:55:00.000Z', now), '1h 5m ago')
  assert.equal(manualRefundExpiryLabel('2026-11-08T13:30:00.000Z', now), 'Expires in 1h 30m')
  assert.equal(manualRefundExpiryLabel('2026-11-08T11:59:00.000Z', now), 'Expired')
})

test('Admin order eligibility hints follow the order state and available permissions', () => {
  const handover = orderActionEligibility({
    status: 'funded',
    paymentStatus: 'succeeded',
    reservation: { status: 'paid' },
    handoverDeadlineAt: '2026-11-08T10:00:00.000Z',
  }, { markHandover: true }, Date.parse('2026-11-07T10:00:00.000Z'))
  assert.equal(handover.handover.allowed, true)
  assert.equal(handover.delivered.allowed, false)
  const cancelledHandover = orderActionEligibility({
    status: 'cancelled',
    fundedAt: '2026-11-07T08:00:00.000Z',
    paymentStatus: 'succeeded',
    handoverDeadlineAt: '2026-11-08T10:00:00.000Z',
  }, { markHandover: true }, Date.parse('2026-11-07T10:00:00.000Z'))
  assert.equal(cancelledHandover.handover.allowed, true)

  const payout = orderActionEligibility({
    status: 'held',
    paymentStatus: 'succeeded',
    reservation: { status: 'paid' },
    deliveredAt: '2026-11-06T10:00:00.000Z',
    hasOpenDispute: false,
    refunds: [],
    amounts: { itemPrice: '1000.00', total: '1100.00' },
    payoutHold: { state: 'held', earliestReleaseAt: '2026-11-08T10:00:00.000Z' },
  }, { releasePayout: true }, Date.parse('2026-11-07T10:00:00.000Z'))
  assert.equal(payout.payout.allowed, false)
  assert.match(payout.payout.hint, /Can be released after/)
  assert.match(payoutReleaseMessage({ earliestReleaseAt: '2026-11-08T10:00:00.000Z' }, Date.parse('2026-11-07T10:00:00.000Z')), /Can be released after/)
  assert.match(payoutReleaseMessage({ earliestReleaseAt: '2026-11-06T10:00:00.000Z' }, Date.parse('2026-11-07T10:00:00.000Z')), /can be released now/)
})

test('FR-65: payout release eligibility explains the first known blocking reason', () => {
  const now = Date.parse('2026-12-24T12:00:00.000Z')
  const validOrder = {
    status: 'held',
    paymentStatus: 'succeeded',
    reservation: { status: 'paid' },
    deliveredAt: '2026-12-20T12:00:00.000Z',
    hasOpenDispute: false,
    refunds: [],
    amounts: { itemPrice: '1000.00', total: '1100.00' },
    payoutHold: { state: 'held', earliestReleaseAt: '2026-12-23T12:00:00.000Z' },
  }
  const cases = [
    {
      name: 'refunded screenshot state takes precedence',
      order: {
        ...validOrder,
        status: 'dispute_refund_required',
        deliveredAt: null,
        refunds: [{ trigger: 'dispute_admin', status: 'succeeded', amount: '1100.00' }],
      },
      allowed: false,
      hint: 'This order was refunded, so no payout is due to the seller.',
      statusLabel: 'Not payable - refunded',
    },
    {
      name: 'refunded order status',
      order: { ...validOrder, status: 'refunded' },
      allowed: false,
      hint: 'This order was refunded, so no payout is due to the seller.',
      statusLabel: 'Not payable - refunded',
    },
    {
      name: 'cancelled order',
      order: { ...validOrder, status: 'cancelled' },
      allowed: false,
      hint: 'This order was cancelled, so no payout is due.',
      statusLabel: 'Not payable - cancelled',
    },
    {
      name: 'delivery not recorded',
      order: { ...validOrder, deliveredAt: null },
      allowed: false,
      hint: 'Delivery has not been recorded yet. Mark the order delivered first.',
      statusLabel: 'Payout held',
    },
    {
      name: 'open dispute',
      order: { ...validOrder, hasOpenDispute: true },
      allowed: false,
      hint: 'Payout release is paused while a dispute is open.',
      statusLabel: 'Paused - dispute open',
    },
    {
      name: 'dispute-paused hold',
      order: { ...validOrder, payoutHold: { ...validOrder.payoutHold, state: 'paused_for_dispute' } },
      allowed: false,
      hint: 'Payout release is paused while a dispute is open.',
      statusLabel: 'Paused - dispute open',
    },
    {
      name: 'release time has not arrived',
      order: { ...validOrder, payoutHold: { ...validOrder.payoutHold, earliestReleaseAt: '2026-12-25T12:00:00.000Z' } },
      allowed: false,
      hint: 'Can be released after 25 Dec 2026, 5:00 PM PKT.',
      statusLabel: 'Payout held',
    },
    {
      name: 'order has another status',
      order: { ...validOrder, status: 'delivered' },
      allowed: false,
      hint: 'Payout is not in a releasable state (Delivered).',
      statusLabel: 'Payout held',
    },
    {
      name: 'payout hold has another state',
      order: { ...validOrder, payoutHold: { ...validOrder.payoutHold, state: 'released' }, latestPayout: null },
      allowed: false,
      hint: 'Hold released. Payout status: Not created',
      statusLabel: 'Released',
    },
    {
      name: 'released hold uses latest payout status despite completed order',
      order: {
        ...validOrder,
        status: 'completed',
        payoutHold: { ...validOrder.payoutHold, state: 'released' },
        latestPayout: { status: 'initiated' },
      },
      allowed: false,
      hint: 'Hold released. Payout status: Initiated',
      statusLabel: 'Released',
    },
    {
      name: 'released hold reports paid payout',
      order: {
        ...validOrder,
        status: 'completed',
        payoutHold: { ...validOrder.payoutHold, state: 'released' },
        latestPayout: { status: 'paid' },
      },
      allowed: false,
      hint: 'Hold released. Payout status: Paid',
      statusLabel: 'Released',
    },
    {
      name: 'released hold reports failed payout',
      order: {
        ...validOrder,
        status: 'completed',
        payoutHold: { ...validOrder.payoutHold, state: 'released' },
        latestPayout: { status: 'failed' },
      },
      allowed: false,
      hint: 'Hold released. Payout status: Failed',
      statusLabel: 'Released',
    },
    {
      name: 'released hold with existing payout but unknown status is unavailable',
      order: {
        ...validOrder,
        status: 'completed',
        payoutHold: { ...validOrder.payoutHold, state: 'released' },
        latestPayout: { status: 'pending' },
      },
      allowed: false,
      hint: 'Hold released. Payout status: Unavailable',
      statusLabel: 'Released',
    },
    {
      name: 'paid reservation and payment are required',
      order: { ...validOrder, reservation: { status: 'cancelled' } },
      allowed: false,
      hint: 'Payout release is not currently available.',
      statusLabel: 'Payout held',
    },
    {
      name: 'unresolved manual refund blocks release',
      order: { ...validOrder, refunds: [{ trigger: 'manual_admin', status: 'requested', amount: '100.00' }] },
      allowed: false,
      hint: 'Payout release is not currently available.',
      statusLabel: 'Payout held',
    },
    {
      name: 'ambiguous partial refund fails closed',
      order: { ...validOrder, refunds: [{ trigger: 'manual_admin', status: 'succeeded', amount: '1000.00' }] },
      allowed: false,
      hint: 'Payout release is not currently available.',
      statusLabel: 'Payout held',
    },
    {
      name: 'missing refund detail fails closed',
      order: { ...validOrder, refunds: undefined },
      allowed: false,
      hint: 'Payout release is not currently available.',
      statusLabel: 'Payout held',
    },
    {
      name: 'missing delivery field fails closed',
      order: {
        ...Object.fromEntries(Object.entries(validOrder).filter(([key]) => key !== 'deliveredAt')),
        payoutHold: { ...validOrder.payoutHold, earliestReleaseAt: '2026-12-25T12:00:00.000Z' },
      },
      allowed: false,
      hint: 'Payout release is not currently available.',
      statusLabel: 'Payout held',
    },
    {
      name: 'eligible payout',
      order: { ...validOrder, refunds: [{ trigger: 'manual_admin', status: 'succeeded', amount: '50.00' }] },
      allowed: true,
      hint: '',
      statusLabel: 'Ready to release',
    },
  ]

  for (const { name, order, allowed, hint, statusLabel } of cases) {
    const eligibility = orderActionEligibility(order, { releasePayout: true }, now).payout
    assert.equal(eligibility.allowed, allowed, name)
    assert.equal(eligibility.hint, hint, name)
    assert.equal(eligibility.statusLabel, statusLabel, name)
  }
})

test('Admin datetime-local values become ISO timestamps with their local offset', () => {
  assert.equal(localDateTimeToIsoWithOffset('2026-11-07T10:15', 300), '2026-11-07T10:15:00+05:00')
  assert.equal(localDateTimeToIsoWithOffset('invalid', 0), '')
})

test('Admin helpers do not write to the console', () => {
  const originalLog = console.log
  const originalError = console.error
  const calls = []
  console.log = (...args) => calls.push(args)
  console.error = (...args) => calls.push(args)
  try {
    buildAdminOrderQuery({ status: 'funded' })
    validatePayoutForm({ payoutReference: 'abc', note: 'note' })
    adminErrorMessage({ status: 400 })
  } finally {
    console.log = originalLog
    console.error = originalError
  }
  assert.deepEqual(calls, [])
})

test('Admin dispute resolution form validates every outcome and required field', () => {
  for (const amount of ['', '0', '-1', '12.345', 'abc']) {
    assert.notEqual(validateDisputeResolution({
      outcome: 'buyer_favor',
      amount,
      reason: 'Reviewed the dispute',
      authenticatorCode: '123456',
    }), '')
  }
  assert.notEqual(validateDisputeResolution({
    outcome: 'split',
    amount: '',
    reason: 'Reviewed the dispute',
    authenticatorCode: '123456',
  }), '')
  for (const amount of ['4300', '4300.5', '4300.50']) {
    assert.equal(validateDisputeResolution({
      outcome: 'buyer_favor',
      amount,
      reason: 'Reviewed the dispute',
      authenticatorCode: '123456',
    }), '')
  }
  assert.equal(normalizeDisputeResolutionAmount('4300'), '4300.00')
  assert.equal(normalizeDisputeResolutionAmount('4300.5'), '4300.50')
  assert.equal(normalizeDisputeResolutionAmount('4300.50'), '4300.50')
  assert.equal(normalizeDisputeResolutionAmount('0'), null)
  assert.equal(normalizeDisputeResolutionAmount('-1'), null)
  assert.equal(normalizeDisputeResolutionAmount('12.345'), null)
  assert.equal(normalizeDisputeResolutionAmount('abc'), null)
  assert.equal(validateDisputeResolution({
    outcome: 'seller_favor',
    amount: '',
    reason: 'Reviewed the dispute',
    authenticatorCode: '123456',
  }), '')
  assert.equal(validateDisputeResolution({
    outcome: 'buyer_favor',
    amount: '4300',
    reason: 'ab',
    authenticatorCode: '123456',
  }), 'Reason must be 3 to 300 characters.')
  assert.equal(validateDisputeResolution({
    outcome: 'buyer_favor',
    amount: '4300',
    reason: 'x'.repeat(300),
    authenticatorCode: '123456',
  }), '')
  assert.notEqual(validateDisputeResolution({
    outcome: 'buyer_favor',
    amount: '4300',
    reason: 'x'.repeat(301),
    authenticatorCode: '123456',
  }), '')
  assert.notEqual(validateDisputeResolution({
    outcome: 'buyer_favor',
    amount: '4300',
    reason: 'Reviewed the dispute',
    authenticatorCode: '',
  }), '')
})
