# Chargebacks runbook

## Purpose

Record and resolve a chargeback without bypassing the payment, payout-hold, or audit paths.

## Who

- An Admin records and resolves the chargeback.
- The owner fills in the payment-provider evidence process and its due date from the issuer's notice.
- A Moderator may review disputes but does not record or resolve chargebacks.

## Steps

1. **Owner:** take the response deadline from the payment provider or issuer notice. The application specs do not define a chargeback response deadline; enter the provider's deadline in the case record outside this application.
2. **Admin:** open **Orders**, open the relevant order, and use **Record chargeback**. Enter a positive amount with at most two decimal places, a 3–100 character reference, and a 3–300 character note; confirm the record and provide a fresh authenticator code. The server rejects an amount above the remaining refundable balance.
3. **Admin:** understand the automatic effects before recording: the application creates an approved refund for provider execution, pauses the shared payout hold while an issue remains, and fails initiated unpaid payouts. A payout already marked paid is not changed. The application form has no evidence attachment field; **label not found in code** for chargeback evidence upload. The owner must use the provider's applicable evidence process.
4. **Admin:** open **Chargebacks**, filter by status if needed, and open the case by its reference. Review the recorded amount, note, order, and refund status.
5. **Admin:** for an open case, choose **Won** or **Lost**, enter a resolution note, confirm, and provide a fresh authenticator code before selecting **Resolve chargeback**. A **Won** result voids a refund that has not succeeded; it cannot reverse a refund already completed. The shared payout hold is cleared only if no other dispute, return, or chargeback remains open.
6. **Admin:** verify the chargeback, refund, payout state, and money-audit event. If the seller payout was already paid, the code records an after-payout audit event but does not claw back that payout. The allocation of chargeback liability remains outside this runbook and requires the owner/legal decision.
7. **Admin:** do not edit chargeback, refund, or payout rows directly, and do not treat the Won/Lost screen outcome as proof that the issuer has completed its own process.

## Verify

- The chargeback has a unique provider reference, accurate amount/note, and expected open/resolved status.
- The linked refund and payout hold reflect the recorded event; after-payout cases have the corresponding audit record.
- The owner has recorded the issuer's actual evidence deadline and submission status outside the app.

## Sources

- `backend/src/modules/chargebacks.service.js` — FR-57/FR-58 record, resolve, payout hold, and refund effects.
- `backend/src/modules/escrowPayments.service.js` — chargeback refund cap and refund execution.
- `backend/src/modules/payout.service.js` — shared payout hold behavior.
- `backend/src/routes/admin.routes.js` — Admin chargeback endpoints and permissions.
- `frontend/src/AdminChargebacks.jsx` — **Chargebacks**, **Won**, **Lost**, and **Resolve chargeback**.
- `frontend/src/AdminOrders.jsx` — **Record chargeback** form.
- `frontend/src/lib/admin.js` — `isValidPositiveChargebackAmount` and chargeback form constraints.
- `backend/specs.md` — FR-57, FR-58, FR-69, and deferred FR-72b.
