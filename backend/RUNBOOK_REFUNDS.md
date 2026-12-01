# Refunds runbook

## Purpose

Use the Admin refund and return flows to request, decide, and verify refunds. A decision is not proof that the payment provider completed the refund.

## Who

- The requesting Admin starts a manual refund.
- A different Admin makes the manual refund decision.
- An Admin decides a return refund.
- The owner handles provider escalation and unresolved legal or payment-policy questions.

## Steps

1. **Requesting Admin:** open **Refunds** and select **Request full refund**. Enter the order ID and select **Check refundable balance**. Review the server-calculated item and delivery amounts, provide a reason, enter a fresh authenticator code, and submit **Request full refund**. This screen requests the full remaining refundable balance; it does not accept a partial amount.
2. **Different Admin:** open the request from **Refunds** and review the order, amount, reason, and expiry. The requester cannot decide their own request. If the refund is still requested and valid, enter a decision reason and fresh authenticator code, then choose **Approve** or **Reject**. Approval is blocked while an initiated payout remains unpaid.
3. **Admin:** for a return, use **Returns**, review the buyer reason and seller response, choose **Approve refund** or **Reject**, record the decision note and seller-at-fault choice where applicable, confirm the decision, and select **Submit return decision** with a fresh authenticator code.
4. **Admin:** after approval, check the refund record until its status is **succeeded**. The approved state queues provider execution; it does not mean the provider has completed it. A successful refund writes one negative `refund` entry to `ledger_entries` using an idempotency key and records a money-audit event.
5. **Admin:** verify anomalies in **Consistency** (`GET /api/admin/consistency-findings`) and follow the finding through the order and refund records. Do not edit the database to clear a finding.
6. **Admin:** use the server's remaining-refundable-balance calculation as the cap. A second open manual refund request is rejected. Refunds are allocated between item price and delivery fee by the server; do not promise a delivery-fee refund unless the displayed decision rules allow it.
7. **Admin:** if a payout is already paid, “no clawback” means this flow does not debit or reverse the seller's paid payout. The refund is still recorded and flagged as after-payout for audit; financial responsibility is not decided by this screen. If a payout is initiated but unpaid, do not mark it paid unless the transfer actually completed; resolve the payout through **Seller payouts** first.
8. **Admin:** use **Retry** only for a failed refund after reviewing its last error code and attempt history. Do not create a duplicate request, promise success while the status is pending, or use direct SQL or an off-platform transfer as a substitute for this flow.

## Verify

- The manual request shows the correct order, full remaining amount, requester, expiry, and decision.
- A successful provider refund has status **succeeded**, a corresponding idempotent `ledger_entries` refund row, and an audit record.
- Review **Consistency** and the order's payout state, especially for a refund after a payout was paid.

## Sources

- `backend/src/modules/escrowPayments.service.js` — FR-69 refundable balance, manual request and decision, refund execution and ledger entry.
- `backend/src/modules/returnRequests.service.js` — FR-43 return decision effects.
- `backend/src/modules/settlementConsistency.service.js` — FR-70 consistency findings.
- `backend/src/routes/admin.routes.js` — refund, return, and consistency endpoints.
- `frontend/src/AdminRefunds.jsx` — **Refunds**, **Request full refund**, and **Retry**.
- `frontend/src/AdminRefundRequest.jsx` — **Check refundable balance** and **Request full refund**.
- `frontend/src/AdminRefundDecision.jsx` — **Approve** and **Reject**.
- `frontend/src/AdminReturns.jsx` — **Returns**, **Approve refund**, and **Submit return decision**.
- `frontend/src/AdminConsistency.jsx` — consistency findings screen.
- `backend/specs.md` — FR-43, FR-45, FR-69, and FR-70.
