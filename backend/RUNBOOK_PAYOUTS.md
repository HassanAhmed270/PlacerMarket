# Payouts runbook

## Purpose

Release eligible seller funds, record manual transfers, and export the payout audit file.

## Who

- An Admin checks the order, hold, and transfer before recording a payout.
- A different Admin approves a payout when its amount is strictly above the configured approval threshold.
- The owner approves payment-provider/legal readiness and production payment enablement.

## Steps

1. **Admin:** open **Orders** and review the order, payment, disputes, refund requests, and **Payout hold**. The order-level hold is stored in `payout_holds`; do not create a parallel hold or alter a hold directly.
2. **Admin:** wait until both configured windows have elapsed: the hold window from the hold start and the complaint window from delivery. The earliest release time is the later of those two timestamps. An open dispute or another blocking issue keeps release paused.
3. **Admin:** use the order's **Release payout** action only when the transfer has actually been made, as the screen warns that it records a manual payout and cannot be undone. For the seller-payout lifecycle, open **Seller payouts** and select the payout to inspect its attempt and approval state.
4. **Admin:** for an amount strictly above the configured threshold, request approval from a different Admin. That Admin uses **Approve payout** with a fresh authenticator check. The initiating Admin cannot approve their own payout. At or below the threshold, the configured two-Admin approval is not required.
5. **Admin:** after the transfer is complete, use **Record manual payment**, enter the method, transfer reference, and **Paid on (PKT)** date, and provide a fresh authenticator code before selecting **Mark paid**. Record a completed transfer only; do not treat an initiated payout as paid.
6. **Admin:** if the transfer failed, use **Record failed transfer** and **Mark failed** with a reason and fresh authenticator check. To try again, use **Retry payout** and **Create retry attempt**. A retry is a new attempt and may need a fresh second-Admin approval.
7. **Admin:** export from **Seller payouts** using **Export payout CSV**, filters, and a fresh authenticator code. The export is limited to 5,000 rows. PKT-readable columns are paired with UTC ISO columns: `initiatedAt_pkt`/`initiatedAt_utc`, `paidOn_pkt`/`paidOn_utc`, and `paidAt_pkt`/`paidAt_utc`.
8. **Owner:** before enabling production buyer payments, complete legal clearance and ensure two distinct, enrolled, non-suspended Admins exist. Production startup refuses `PAYMENTS_ENABLED=1` without the two-Admin condition. Payment-provider setup and the legal decision are owner actions, not payout-screen settings.

## Verify

- The order is delivered, both release windows have elapsed, the hold is not paused, and no open issue blocks release.
- The payout attempt, approval (when required), transfer details, and money-audit record agree.
- The CSV has PKT and UTC columns and contains no seller contact or bank/wallet details.

## Sources

- `backend/src/modules/payout.service.js` — FR-45b through FR-45h and FR-65 hold and release rules.
- `backend/src/modules/sellerPayouts.service.js` — FR-48 payout attempts, approval, paid/failed transitions, date formatting, and CSV.
- `backend/src/routes/admin.routes.js` — seller-payout and order payout endpoints.
- `backend/src/config.js` — production payment enablement precondition.
- `frontend/src/AdminOrders.jsx` — **Release payout** warning and order actions.
- `frontend/src/AdminSellerPayouts.jsx` — **Seller payouts** and **Export payout CSV**.
- `frontend/src/AdminSellerPayoutDetail.jsx` — **Approve payout**, **Record manual payment**, **Mark paid**, **Record failed transfer**, **Mark failed**, and **Retry payout**.
- `backend/specs.md` — FR-45b through FR-45h, FR-48, FR-65, and FR-69.
