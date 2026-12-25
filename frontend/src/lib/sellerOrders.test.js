import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  getSellerDisputeLabel,
  getHeldFundsBanner,
  getSellerEarningsRows,
  getSellerHandoverDeadline,
  getSellerOrderStatusMessage,
  getSellerPayoutLabel,
  getSellerPayoutStatusLabel,
} from './sellerOrders.js'

test('FR-34: seller order labels cover every funded and delivery status', () => {
  assert.deepEqual(getSellerOrderStatusMessage('funded'), {
    title: 'Paid',
    message: 'Payment is confirmed.',
  })
  assert.deepEqual(getSellerOrderStatusMessage('handed_to_delivery'), {
    title: 'Handed to delivery',
    message: 'The order has been handed to the delivery partner.',
  })
  assert.deepEqual(getSellerOrderStatusMessage('held'), {
    title: 'Delivered',
    message: 'The order has been marked delivered.',
  })
  assert.deepEqual(getSellerOrderStatusMessage('delivered'), {
    title: 'Delivered',
    message: 'The order has been marked delivered.',
  })
  assert.deepEqual(getSellerOrderStatusMessage('completed'), {
    title: 'Order complete',
    message: 'This order is complete.',
  })
  assert.deepEqual(getSellerOrderStatusMessage('cancelled'), {
    title: 'Order cancelled',
    message: 'This order was cancelled.',
  })
  assert.deepEqual(getSellerOrderStatusMessage('unexpected'), {
    title: 'Order status',
    message: 'The latest order status is shown here.',
  })
})

test('FR-34: seller handover deadline labels apply only to funded orders', () => {
  const deadline = '2026-11-07T10:00:00.000Z'
  const deadlineText = 'Handover deadline: 7 Nov 2026, 3:00 PM PKT'
  assert.deepEqual(getSellerHandoverDeadline('funded', deadline, Date.parse('2026-11-07T10:00:01.000Z')), {
    text: deadlineText,
    overdue: true,
  })
  assert.deepEqual(getSellerHandoverDeadline('funded', deadline, Date.parse('2026-11-07T09:59:59.000Z')), {
    text: deadlineText,
    overdue: false,
  })
  for (const status of ['handed_to_delivery', 'held', 'delivered', 'completed', 'cancelled']) {
    assert.deepEqual(getSellerHandoverDeadline(status, deadline, Date.parse('2026-11-07T10:00:01.000Z')), {
      text: '',
      overdue: false,
    })
  }
  assert.deepEqual(getSellerHandoverDeadline('funded', null, Date.parse('2026-11-07T09:59:59.000Z')), {
    text: '',
    overdue: false,
  })
})

test('FR-34: seller payout labels cover every payout hold state', () => {
  assert.equal(
    getSellerPayoutLabel('held'),
    'Payout held. Our team releases it manually after the hold and complaint periods.'
  )
  assert.equal(getSellerPayoutLabel('paused_for_dispute'), 'Payout paused because of a dispute.')
  assert.equal(getSellerPayoutLabel('released'), 'Payout released.')
  assert.equal(getSellerPayoutLabel('force_released'), 'Payout released.')
  assert.equal(getSellerPayoutLabel(null), 'No payout hold yet.')
})

test('FR-49, FR-65: seller earnings rows format string amounts and handle missing snapshots', () => {
  assert.deepEqual(getSellerEarningsRows(null), [])
  assert.deepEqual(getSellerEarningsRows({ itemPrice: '12000.00', earnings: null }), [])
  assert.deepEqual(getSellerEarningsRows({
    itemPrice: '12000.00',
    earnings: {
      commissionPercent: '6.50',
      commissionAmount: '780.00',
      sellerNetAmount: '11220.00',
    },
  }), [
    { label: 'Item price', value: 'PKR 12,000.00' },
    { label: 'Commission (6.50%)', value: 'PKR 780.00' },
    { label: 'Your net earnings', value: 'PKR 11,220.00' },
  ])
})

test('FR-48, FR-65: seller payout state labels prioritize refunds and expose safe payout details', () => {
  const cases = [
    {
      name: 'identity hold',
      order: { fundsHeldForVerification: true },
      expected: 'Waiting for identity verification',
    },
    {
      name: 'held window',
      order: { payoutHoldState: 'held', payoutHoldEarliestReleaseAt: '2026-12-26T10:00:00.000Z' },
      now: Date.parse('2026-12-25T10:00:00.000Z'),
      expected: 'Held until 26 Dec 2026, 3:00 PM PKT',
    },
    {
      name: 'released and not created',
      order: { payoutHoldState: 'released', payout: null },
      expected: 'Payout is being set up by the admin',
    },
    {
      name: 'initiated',
      order: { payout: { status: 'initiated' } },
      expected: 'Payout approved. The admin is preparing your transfer.',
    },
    {
      name: 'paid',
      order: {
        payout: {
          status: 'paid',
          paidOn: '2026-11-16',
          method: 'bank',
          transferReference: 'BANK-123',
        },
      },
      expected: 'Paid on 2026-11-16 via bank. Reference BANK-123.',
    },
    {
      name: 'failed',
      order: { payout: { status: 'failed', failureReason: 'private admin detail' } },
      expected: 'Payout failed. Support will contact you.',
    },
    {
      name: 'unknown status',
      order: { payout: { status: 'unknown' } },
      expected: 'Not yet released',
    },
    {
      name: 'refunded order with no payout',
      order: { status: 'refunded', payout: null, payoutHoldState: 'released' },
      expected: 'Refunded to the buyer. No payout for this order.',
    },
    {
      name: 'cancelled order',
      order: { status: 'cancelled', payout: null },
      expected: 'Refunded to the buyer. No payout for this order.',
    },
    {
      name: 'dispute resolved for buyer',
      order: { disputeStatus: 'resolved_refund', disputeOutcome: 'buyer_favor', payout: null },
      expected: 'Refunded to the buyer. No payout for this order.',
    },
    {
      name: 'buyer-favor outcome',
      order: { disputeOutcome: 'buyer_favor', payout: null },
      expected: 'Refunded to the buyer. No payout for this order.',
    },
  ]

  for (const { name, order, now, expected } of cases) {
    assert.equal(getSellerPayoutStatusLabel(order, now), expected, name)
  }
})

test('FR-65: held-funds banner appears only while identity verification holds the payout', () => {
  assert.equal(getHeldFundsBanner({ fundsHeldForVerification: true }),
    'Payout is held until seller identity verification is complete.')
  assert.equal(getHeldFundsBanner({ fundsHeldForVerification: false }), '')
  assert.equal(getHeldFundsBanner(null), '')
})

test('FR-34: seller dispute labels cover every dispute status and leave null unlabeled', () => {
  assert.equal(getSellerDisputeLabel('open'), 'A dispute is open.')
  assert.equal(getSellerDisputeLabel('seller_responded'), 'A dispute is open.')
  assert.equal(getSellerDisputeLabel('resolved_release'), 'The dispute was decided in your favour.')
  assert.equal(
    getSellerDisputeLabel('resolved_refund'),
    "The dispute was decided in the buyer's favour; payout stays paused."
  )
  assert.equal(getSellerDisputeLabel('resolved_other'), 'The dispute is closed.')
  assert.equal(getSellerDisputeLabel(null), null)
})
