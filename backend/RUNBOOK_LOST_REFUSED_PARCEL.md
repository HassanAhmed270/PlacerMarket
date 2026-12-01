# Lost or refused parcel runbook

## Purpose

Record a courier refusal without changing money, or record a lost parcel through the full-refund path.

## Who

- An Admin records the delivery outcome.
- A second Admin is not required by the lost-delivery action, but the acting Admin needs a fresh authenticator check.
- The owner resolves any courier or policy question not covered by the application.

## Steps

1. **Admin:** open **Orders**, select the order, and check its delivery status and prior delivery-attempt record. The screen only offers the outcome forms for `handed_to_delivery` or `out_for_delivery` orders that have not been marked delivered; the server additionally requires a paid reservation and handover.
2. **Admin:** for a refusal, confirm a failed delivery attempt exists, enter a note, confirm the record, and select **Record refused delivery**. This records the refusal only; it does not create a refund or charge the buyer.
3. **Admin:** for a lost parcel, first resolve any open dispute. Enter a reason, confirm, and provide a fresh authenticator code for `refund.decide`; review the warning exactly as shown: “This refunds the buyer in full and fails any payout that has not been paid. A payout that was already paid is not changed.” Then select **Mark delivery lost**.
4. **Admin:** wait for the refreshed order detail and verify the lost outcome, full refund state, failed initiated payout if present, and audit record. Paid payouts remain unchanged and are flagged as lost-after-payout.
5. **Admin:** do not use the lost action for an order already delivered, an unpaid reservation, an order without handover, a duplicate lost outcome, or an order with an open dispute. Do not record a refusal until a failed delivery attempt is present.

## Verify

- A refusal has an accurate note and a prior failed delivery attempt, with no refund created by the refusal action.
- A lost outcome has a full refund record, unpaid initiated payouts are failed, and already-paid payouts are unchanged.
- The order detail and money-audit records agree with the recorded outcome.

## Sources

- `backend/src/modules/delivery.service.js` — FR-33b delivery outcome eligibility and transactional effects.
- `backend/src/modules/sellerPayouts.service.js` — FR-33b fails initiated unpaid payouts without touching paid payouts.
- `backend/src/modules/escrowPayments.service.js` — FR-33b full delivery-lost refund.
- `backend/src/routes/delivery.routes.js` — Admin refused/lost delivery routes.
- `frontend/src/AdminOrders.jsx` — **Record refused delivery**, **Mark delivery lost**, and the lost-delivery warning.
- `frontend/src/lib/admin.js` — `deliveryOutcomeEligibility`.
- `backend/specs.md` — FR-33b and FR-72e.
