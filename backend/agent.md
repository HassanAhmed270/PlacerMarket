# agent.md — Poshaak backend router

Read this file first for **where things are**. Read `rules.md` for **how to
behave** — spec discipline, ownership rules, testing/commit requirements.
Both apply on every task, no exceptions. Plain Node.js + Express 5, plain
JavaScript (no TypeScript, no DI framework). This is a **website backend**
(React+Vite frontend) — not a native app; no app-store/PWA work is in scope.

**Project name:** Poshaak is the single, current name (earlier files and chats
say "Marketplace" — same project). **Reading order for a new session:**
`HANDOFF.md` → `DEVELOPMENT_HANDOFF.md` → `MASTER_PROJECT_CONTEXT.md` → this file → `rules.md`
→ `Phases.md` → `security.md` → `specs.md` → `open-questions.md`.

## Phase status - Phase 5 backend complete

**Phase 5 close-out (2026-11-19):** Phase 5 backend is complete (stages 5.1 to 5.8b merged to main at 0460ecc51c26da877f294177174ab7453b018da9, verified 2026-11-19); frontend for Phase 5 flows and the owner's browser click-through are not done. After Stage 6.0, expect backend unit 68 suites / 1021 tests and integration 47 suites / 579 tests; `npm audit --omit=dev` shows only the 3 known moderate node-pg-migrate findings (owner exception SEC-31). Business rules in force: no automatic clawback from sellers; the platform absorbs post-handover chargebacks and flags them; a paid payout is never changed by a later refund, dispute, return, lost parcel or chargeback (an audit event is written). `PAYMENTS_ENABLED` stays off until legal clears holding customer funds and two distinct enrolled Admins exist. Only a fake gateway exists.

**Stage 6.0 - hardening:** commission changes require a `commission.update` step-up grant (migration 043) and write a `commission_percent_changed` audit event; payout hold release uses `order_payout_hold_released`; Moderator navigation hides Admin-only links. Verified: backend unit 68 suites / 1021 tests; integration 47 suites / 579 tests (three runs); frontend 66 tests, lint/build/bundle check passed (largest public route 76.6 KB gzip). Second-Admin script diagnosis is documented in the stage report.

**Stage 6.1 - seller flows (frontend):** additive seller and buyer order reads expose latest return details, dispute id/action flags, and safe lost/refused delivery outcomes (`outcome`, `recordedAt` only). Seller screens cover return responses, dispute evidence and party evidence, buyer reviews and blind reveal, and lost/refused status. Verified: backend unit 68 suites / 1028 tests; integration 47 suites / 580 tests (three successful runs); frontend 86 tests, lint: 0 warnings, build/bundle check passed (largest public route 77.4 KB gzip). Buyer refusal-at-the-door self-service remains out of Phase 6; the Admin records refused/lost outcomes. The API still returns chargeback statuses to buyers and sellers, but no seller or buyer screen renders them.
**Stage 6.2 - buyer flows:** backend unit 68 suites / 1029 tests; integration 47 suites / 587 tests (three clean runs); frontend 91 tests, lint 0 warnings and 0 errors, build and bundle check passed (largest public route 77.5 KB gzip). The buyer summary exposes additive `returnFiling.canRequestReturn`, shared with the return-filing complaint window; buyer list exposes disputeStatus only. Buyer Order, Dispute and My Orders cover return filing/status, dispute evidence/status/withdrawal, refused/lost delivery outcomes and seller review/blind reveal. Public seller reviews are not in this stage; chargebacks are never rendered or used in buyer logic.

**Stage 6.3 - reviews:** public listing reviews are exposed by `GET /api/discovery/listings/:id/reviews`, reuse public seller-review visibility and pagination, and never expose seller, user, order or email identifiers. The public listing page lazy-loads a Reviews section with reporting; the report flow refreshes the session when needed. Moderators use /moderation and the shared queue can hide reviews; Admins use /admin/reviews and can also restore reviews with a typed reason and confirmation. Backend unit 68 suites / 1030 tests; integration 47 suites / 590 tests (three clean runs); frontend 96 tests, lint clean, build and bundle check passed (largest public route 77.9 KB gzip).

**Stage 6.4 - Admin operations:** Admin return and chargeback queues/detail screens, return decisions, chargeback recording/resolution, consistency findings, and Admin order-detail delivery outcomes/actions are implemented. Refused delivery is record-only; lost delivery uses confirmation and a fresh `refund.decide` grant with the warning that buyer funds are fully refunded and a paid payout is untouched. `AdminDisputes` accepts `canResolve` and defaults to enabled for Admins; `/moderation` mounts it read-only. Returns, Chargebacks and Consistency are Admin-only navigation links.

**Current Phase 6 status (2026-12-01): IN PROGRESS.** Stages 6.0–6.7 are
implemented on this branch. The Stage 6.8/6.9 documentation deliverables are
committed: six operational runbooks, the watermark regeneration gap/runbook,
and the 25-row prototype gap sweep plus 60 proposed-tick reviews. These
documentation deliverables do not close either full stage or the launch gate.
Load-test scripts and approved targets, final CI/audit evidence, production
infrastructure, owner/browser checks, final watermark artwork, and remaining
security decisions remain open. SEC-14 RLS remains **not adopted** pending owner
confirmation. No spec/security checkboxes were changed. See
`PHASE6_LAUNCH_READINESS_REPORT.md` and `GAP_LIST_SWEEP_REPORT.md`.

Known backlog also includes the consistency read flag using a write
transaction; seller error banner position; Moderator disputes remaining
read-only; buyer refusal-at-the-door out of scope; chargeback statuses returned
by the API but not rendered; and test-infrastructure debt around `Date.now`
fixtures and tests that leave users behind.

FR-28 Admin/team messaging uses migration 048 and separate Admin thread,
message, announcement, and recipient tables; the listing-bound buyer/seller
conversation tables remain unchanged. Promotion broadcasts use the user's
`marketing_opt_in` preference and require a `message.broadcast` step-up grant;
announcements are in-app only, and direct-message email checks use the generic
notification pattern.

**Phase 3 gate refresh (2026-10-25):** see `PHASE3_GATE_REPORT.md` for the
item-by-item status. Backend unit/smoke passed 46 suites/581 tests; frontend
tests passed 16/16, lint and production build passed, and the largest public
route measured 75.1 KB gzip against the 200 KB budget. The guarded integration
suite did not start because `TEST_DATABASE_URL` is unset in this workspace;
integration-dependent claims remain unverified in this run. Phase 3 is not
closed. Production CDN/snapshot serving and other hosted checks remain pending.

**Phase 4 documentation sync (2026-10-28):** the owner decision record is
`DECISIONS_2026-10-25.md`; Phase 4 Task 0 is design-only. Fixed-price Buy
creates a reservation directly (`reserved`, with a temporary legacy `Bag`
alias); it does not depend on offers. The order/payment scope, launch checks,
and the confirmed D1/D2 boundaries (2026-10-29) are in `specs.md`, `Phases.md`,
`open-questions.md`, and `LIVE_CHECKS.md`. No Phase 4 code/schema change is
claimed by this documentation update.

**Phase 2 handoff (2026-10-23):** listing core repairs, local media
processing/storage adapter, photo moderation, listing revisions, and workspace
screens are implemented. Detailed evidence and remaining gate items are in
`PHASE2_PROGRESS.md` and `PHASE2_GATE_REPORT.md`. Listing revisions require
`LISTING_REVISIONS_ENABLED=1` in production; the production default is off.
The configured local database URL and JWT secret were used. Migrations 001–012,
seeders, API and worker startup, Vite routes, live CORS, and the 14-step demo
passed. Phase 2 remains not closed; production storage/provider checks and
named frontend behavior evidence remain pending. The revisions plan is marked
implemented per the 2026-10-22 corrections.

Decided in the scale/escrow/auth program (see `specs.md` sections 13–20 and
`MASTER_PROJECT_CONTEXT.md`): Phase 0b now has `worker.js`, `lib/queue.js`
(PostgreSQL queue with transactional notification enqueue), and a Redis
connection lifecycle. Payment webhook inbox, object storage and the
image/video/story pipeline, a CDN and cache headers, PgBouncer,
the `listing_search` table and
suggestions, worker-generated HTML snapshots, JWT auth with two-factor login,
escrow payments through a gateway, versioned listing content, encrypted
CNIC/payout fields and append-only ledger tables. Phase 0 authentication now
includes validated Argon2id registration, buyer and pre-enrollment seller email-code login, staff TOTP,
durable rotating refresh sessions, self-service password reset, and one-time
TOTP-enrolled admin bootstrap. Email verification, strict high-value approval
gating and signup/login/reset/message/offer limits are implemented. Live
provider delivery, real-Redis verification and deployment checks remain pending.
Seller TOTP enrollment, backup codes, action-bound step-up, payout encryption,
payout change notice/hold gates, first-payout identity guard, and the Stage 7
seller/Admin workspace are implemented. PostgreSQL payout regression is pending
an available `TEST_DATABASE_URL`; account recovery and passkey fallback remain
parked.
The COD-era harness
described below remains the baseline for the rest of the system.

Runtime configuration is centralized in `src/config.js`; credential-dependent
interfaces live under `src/lib/adapters/`. Production requires configured
provider credentials and rejects placeholders/fakes. Non-production fakes
require explicit adapter selection and `ALLOW_FAKE_ADAPTERS=true` or the
development-only `DEV_FAKES=1`; the latter adds a temporary-file email outbox
and `/api/dev/outbox` only in non-production. Demo database seeding requires a
localhost database name containing `demo`, `dev`, or `local`. Live checks are
tracked in `LIVE_CHECKS.md`.

Payout encryption uses `src/lib/keyProvider.js` and
`src/lib/payoutEncryption.js`. The environment key map is JSON from stable key
IDs to base64-encoded 32-byte keys; `PAYOUT_ENCRYPTION_ACTIVE_KEY_ID` selects
the write key. `npm run keys:rotate` re-encrypts stored seller envelopes with
the active key while keeping old keys available for reads. Never log envelopes
or key material; operators retain old keys through the documented rollback
window and maintain an offline master-key backup.

Manual identity verification is owned by `users.service.js`; the Admin facade
delegates there and route permission `seller_identity.verify` is Admin-only.
`src/lib/adapters/identityVerifier.js` provides the manual-admin adapter and a
test fake that requires `DEV_FAKES=1`; verification accepts only a short note
and records audit metadata without retaining identity documents or numbers.

Seller authenticator state and step-up grants are owned by `users.service.js`.
Sellers without TOTP must complete password plus email-code login before an
enrollment-only session can access authenticator setup/confirmation,
logout and refresh. Step-up grants are bound to an active session and action;
consume them before performing the corresponding protected operation. New
device identities are HMAC-hashed and new-device notices are queued through the
existing encrypted email queue. See `PHASE1_PROGRESS.md` for route contracts.

`npm run admin:create` is an interactive, one-time bootstrap. It requires
`STAFF_TOTP_ENCRYPTION_SECRET` from the deployment secret store and asks the
operator to confirm TOTP enrollment. Never put that key in `.env.example` or
source control. Frontend auth routes are under `/login`, `/register`,
`/forgot-password`, and `/reset-password`; the authenticated seller/Admin
workspace is at `/account`. Access tokens stay in module memory. The frontend
uses the real API; `VITE_DEV_FAKES=1` shows the development-fakes banner.

**SEO-GATE:** work touching titles, meta descriptions, headings, alt text,
keywords, structured data, URLs/slugs, canonical/robots rules, the sitemap or
snapshot templates is discussion-gated — stop and ask the human (`rules.md`
Section 10; rows FR-82 to FR-82d are tagged `(DISCUSS)`).

## Rule zero: one table, one owner

Every table in schema.sql is owned by exactly one `modules/*.service.js`
file. **Writes** to a table you don't own are never allowed — call the
owning service's exported function. **Reads** of a single row from a table
you don't own should also go through the owner; direct read-only
`SELECT`/`JOIN` on another module's table is allowed only for multi-table
list/queue views and notification-recipient lookups, each marked with a
`// cross-module read: <table> (owned by <module>)` comment (full wording
in `rules.md` Section 2). `admin.service.js` owns no tables at all (see its
own section below).

Existing code that predates this wording and still does an unmarked
single-row cross-module read (to be routed through the owner or marked
later): `orders.service.createBagEntry()` (reads `conversations`),
`listings.service.getModerationQueue()` (subquery on `platform_settings`).

## Module → file → spec map

| Module (specs.md #) | FR range | Service file | Tables owned |
|---|---|---|---|
| 1. Identity & Users | FR-01–10 | `modules/users.service.js` | cities, users, seller_applications, seller_profiles, auth_sessions, email_login_codes, password_reset_tokens, staff_totp_credentials |
| 2. Catalog | FR-11–14a | `modules/catalog.service.js` | main_categories, sub_categories, measurement_field_defs |
| 3. Listings | FR-15–21a | `modules/listings.service.js` | listings, listing_measurements, listing_images, listing_evidence |
| 4. Search & Discovery | FR-22–27a | `modules/discovery.service.js` | favorites (listing images read via listings.service.js; review aggregates and public review reads via reviews.service.js) |
| 5. Messaging & Negotiation | FR-28–31 | `modules/negotiation.service.js` | conversations, messages, offers |
| 6. Orders | FR-32–34, FR-61–62 owner operations | `modules/orders.service.js` | orders |
| 6b. Reviews | FR-27b | `modules/reviews.service.js` | reviews, review_reports, review_moderation_events |
| 6a. Reservations | FR-32a, FR-61–63a | `modules/reservations.service.js` | reservations, supported_delivery_cities |
| 7. Payments & COD (legacy COD paths) | FR-36–38 | `modules/payments.service.js` | cod_collections (also owns FR-41a reconciliation — see correction note below) |
| 7a. Escrow Payments | FR-60a, FR-61–62, FR-65, FR-77b | `modules/escrowPayments.service.js` | payments, webhook_inbox, refunds, ledger_entries |
| Shared Money Audit | FR-45, FR-65, FR-68, FR-69, FR-72, FR-77b | `modules/moneyAudit.service.js` | money_audit_events |
| 8. Delivery | FR-33b, FR-39–42, FR-72e | `modules/delivery.service.js` | delivery_partners, delivery_status_log, delivery_outcomes, order_exceptions |
| 9. Disputes | FR-43–45a | `modules/disputes.service.js` | disputes, dispute_evidence |
| 9a. Payout Hold Window | FR-45b–45h, FR-65 reservation payout | `modules/payout.service.js` | payout_holds |
| 9b. Returns | FR-43, FR-45, FR-56 | `modules/returnRequests.service.js` | return_requests |
| 9c. Chargebacks | FR-57–58 | `modules/chargebacks.service.js` | chargebacks |
| 9d. Seller Held Funds | FR-65 | `modules/sellerHeldFunds.service.js` | seller_held_funds |
| Account Deletion | FR-88 | `modules/accountDeletion.service.js` | account_deletion_requests |
| 10. Commission & Settlement | FR-46–50a | `modules/settlement.service.js` | platform_settings, settlements |
| 11. Notifications | FR-51 | `modules/notifications.service.js` | notifications |
| 12. Administration | FR-52–59 | `modules/admin.service.js` | **none** — thin orchestration only |

`modules/availability.service.js` owns no tables; it provides shared SQL
fragments for live reservation/sold predicates, search-index projection, and
seller-action guards. `reservations.service.js` enqueues listing-search and
page-snapshot updates in the Buy transaction. `orders.service.js` keeps those
projections synchronized for legacy order transitions. Listing revision
approval and seller pause/removal call the shared predicates synchronously;
blocked revision notices use the existing notification event/queue path.
Reservation Buy uses `users.service.js` to lock the buyer and
`orders.service.js` to cancel expired owning orders before closing reservations.

`modules/accountDeletion.service.js` coordinates anonymization through the
owning users, orders, reservations, listings, discovery, notifications,
disputes, returns, chargebacks and payout services. Its Admin queue is a
bounded cross-module view; action-time blocker checks call their owning
services in the same transaction.

For FR-63a moderator take-downs, `listings.service.js` reads live reservation
state through `reservations.service.js`; `escrowPayments.service.js` injects
the system-refund handler through `listings.setSystemTakedownHandler()` so the
listing and escrow services do not introduce a circular require.

**Canonical money-row lock order (FR-63a, FR-63c):** lock the listing first,
then the buyer's `users` row, then the order, reservation, payment, and finally
refund or webhook-inbox rows. When a listing id is reachable only through an
order, first read its immutable order context without a lock, lock the listing,
then lock and re-read the remaining rows in this order and verify that the
context still matches. Buy expiry closes its order before changing its
reservation. Queue consumers rely on queue retries; only the explicitly opted-in
request transactions use bounded transaction retries.

Root-level, not tied to one module:
- `db.service.js` — the only file that imports `pg` directly; exports `read`, `write`, compatibility `query`, `many`, `one`, `withTransaction`, and opt-in `withTransactionRetry` (one planned, named exception: `lib/queue.js`, `rules.md` Section 11).
- `lib/errors.js` — shared error classes (`NotYetSpecifiedError`, `NotImplementedError`, `NotFoundError`, `ValidationError`, `ForbiddenError`) — which to use when is in `rules.md` Section 4.
- `lib/events.js` — the only place event-name strings are defined.
- `lib/eventBus.js` — shared in-process `EventEmitter` (notification decoupling — user's chosen pattern over direct calls).
- `lib/roles.js` — FR-05a Admin vs. Moderator/Ops permission matrix.
- `middleware/auth.js`, `middleware/errorHandler.js` — route-layer plumbing.
- `routes/*.routes.js` — one per module, thin: parse request → call service → shape response. **No controllers layer** (confirmed decision — routes call services directly).

## Don't guess — the 5 OPEN items and how each is actually handled in code

Only 2 of the 5 have a hard runtime guard. The other 3 already have a
working interim default (per schema.sql's own implementation notes) — don't
add a guard where one isn't needed, and don't remove the two that exist.

| FR | What's open | How the code handles it right now |
|---|---|---|
| **FR-33b** | COD refusal penalties, restrictions, and return logistics remain undefined | The Stage 5.5a Admin record-only path is implemented in `delivery.service.js`; `orders.service.handleRefusalAtDoor()` remains a guard for the undefined legacy COD flow. |
| **FR-45a** | Dispute outcome granularity — decided in Stage 5.4 | `disputes.service.resolveDispute()` supports Admin-only buyer_favor, seller_favor, and split outcomes with an action-bound step-up grant and exact-decimal refund amount. |
| **FR-50a** | Settlement math for a partial refund — implemented in Stage 5.4 | `settlement.service.calculateSettlement()` receives the resolved amount from `payout.service.js` and computes exact decimal-string settlement values. |
| **FR-18a** | Verified-badge criteria — undefined | **No guard.** `listings.service.setVerifiedBadge()` is a plain manual boolean a moderator sets after reviewing evidence — that IS the decided interim behavior. |
| **FR-08b** | High-value listing pending registered-email verification under the temporary policy | Address verification is implemented in Phase 0 through an encrypted queue and single-use codes; live provider delivery remains pending. Current listing code blocks publication above the configured threshold. No manual identity-review path or `held_pending_id` status is used. Email verification confirms control of the address, not legal identity, and must not set `seller_profiles.id_verified`. |

`FR-40a` (delivery partner count/city assignment) isn't in the table above
because it has no guard either — `delivery_partners.city_id` is nullable on
purpose so the schema works whichever way this eventually gets decided.

## Cross-module dependency map (the parts that aren't obvious from one file)

- **FR-48 / FR-66 / FR-83l payout gate:** `settlement.routes.js` injects
  `users.service.assertPayoutAllowed` into `settlement.service.initiateSellerPayout`;
  the settlement module does not require the users module, avoiding a cycle.
- **DEV_FAKES email:** `worker.js` uses `lib/adapters/devEmailOutbox.js` only
  when explicitly opted in outside production. `app.js` conditionally mounts
  `GET/DELETE /api/dev/outbox`; the message file is kept under the OS temp dir.

- **FR-45f (force-release gate)**: `payout.service.forceReleasePayoutEarly()`
  calls `disputes.service.hasOpenDispute()` **synchronously, directly** —
  never via the event bus. This gates an admin decision inside one request;
  it must not depend on whether an async event has been processed.
- **FR-43, FR-45 (returns)**: `returnRequests.service.js` owns
  `return_requests`. The return route injects dispute checks, and return
  decisions use the existing `payout_holds` pause/restore helpers,
  `sellerPayouts.service.js` payout-failure helper, and
  `escrowPayments.service.js` refund creator. `disputes.routes.js` injects
  the return-open check into dispute filing to enforce one open case per
  order without a service cycle. A payout hold remembers its prior state
  while paused so resolving an issue restores previous payout eligibility.
- **FR-45g (durable dispute pause)**: `disputes.routes.js` injects
  `payout.service.pausePayoutHoldForDispute()` into `fileDispute()`, which writes
  `payout_holds.state = 'paused_for_dispute'` in the same transaction as the
  dispute. `sellerPayouts.service.js` checks that persisted hold before payout
  creation, approval, payment, and retry; resolution clears the hold in its
  transaction. Do not rely on an in-memory event for payout eligibility.
- **FR-43 dispute filing**: `disputes.service.fileDispute()` uses the owning
  `listings`, `users`, `orders`, and `reservations` service functions for
  canonical lock order, then checks for an existing dispute while the order
  is locked. It reads payout status through `sellerPayouts.service.js` and
  receives the `payout.service.js` hold-write function from the route, avoiding
  a circular service dependency.
- **FR-45 dispute resolution**: reservation-backed resolutions acquire the
  canonical listing, buyer, order, reservation and payment locks before
  updating the dispute. `payout.service.js` handles the awaited
  `DISPUTE_RESOLVED` event in that transaction; for buyer-favour resolutions,
  it requests the `order_exceptions` write through a transaction-aware event
  handled by the table-owning `delivery.service.js`, avoiding a payout/delivery
  service require cycle. `disputes.routes.js` and the Admin facade inject
  `sellerPayouts.failInitiatedPayoutForDispute()` for buyer-favour and split
  decisions; the seller-payout owner marks initiated attempts failed and audits
  them in the same transaction before the dispute refund is created.
- **FR-65 manual payout**: `payout.service.releaseReservationPayout()`
  orchestrates one transaction and calls the owning `listings`, `users`,
  `orders`, `reservations`, `escrowPayments`, and `settlement` functions.
  The order completion is atomic with hold release, settlement, and audit
  writes; the manual path emits no notification or order event. For an
  unverified seller it calls `sellerHeldFunds.service.js` to own the held
  proceeds record instead of creating a payout.
- **FR-65 held funds**: `sellerHeldFunds.service.js` owns
  `seller_held_funds`, uses the orders/listings/users/reservations/escrow
  owner functions for payout locks, and calls only
  `sellerPayouts.createInitiatedPayout()` and `moneyAudit.service.js` when
  handling Admin decisions. Reminder events are awaited in the held-funds
  transaction; the notification listener reads `seller_held_funds` only to
  resolve its seller.
- **FR-48 approval threshold**: `sellerPayouts.service.js` reads
  `payout_two_admin_threshold` through `settlement.service.js` (including
  within the paid/approval transaction); it does not query `platform_settings`
  directly.
- **FR-68 (Admin-delivered reservation orders)**: `delivery.service.js`
  uses `orders.service.js` for the order-state transition, `payout.service.js`
  for the transaction-aware payout-hold insert, and
  `moneyAudit.service.js` for the money-audit row. It emits
  `events.PAYOUT_HELD` only after the transaction commits.
- **FR-33b (record-only buyer refusal)**: `delivery.service.js` moves an
  attempted reservation order into the existing `refused_at_door` status and
  owns the `delivery_outcomes` record. It does not impose a money penalty,
  buyer restriction, or automatic refund. The `delivery_refused_recorded`
  audit is written through `moneyAudit.service.js`; notification payloads omit
  the Admin identity. Moderator/Ops can read only the outcome record through
  the dedicated delivery-outcomes route, without access to the full Admin
  order detail.
- **FR-33b (lost parcel)**: `delivery.service.js` requires the existing
  `refund.decide` step-up grant and refuses an open dispute. In one transaction
  it records the lost outcome, fails initiated unpaid payouts, creates an
  approved `delivery_lost` refund, and queues buyer/seller delivery notices.
  Paid payouts remain untouched and are surfaced by `lostAfterPayout`.
- **FR-68 (Admin order reads)**: `delivery.service.js` composes the Admin
  reservation-order list/detail views. The bounded multi-table list query is
  the documented cross-module read-view exception; detail fields come from
  exported owner helpers in orders, listings, users, reservations, escrow,
  payout and disputes. Delivery status/tracking and exception metadata stay
  with `delivery.service.js`. The list sorts by `(created_at, id)` descending;
  `before` and `nextBefore` are reservation-backed order UUIDs for strict
  keyset pagination, with no offset.
- **Admin contact reveal**: `admin.service.js` delegates the atomic reveal and
  PII-free audit write to `users.service.js`; orders, disputes and seller
  payouts validate their own context records, while users validates
  seller-application ownership. Admin list views receive masked contact
  summaries from `users.service.js`.
- **FR-34 (seller order reads)**: `orders.routes.js` composes seller-safe
  list/detail responses from owner-scoped order rows and batched read helpers
  in listings, reservations, payout and disputes. Each helper returns only
  listing title/image, reservation currency/city, payout hold state, or dispute
  status; no buyer identity or delivery address-line data is included.
- **FR-72e (order exception resolution)**: `delivery.service.js` owns and
  resolves `order_exceptions`; it delegates the resolution money-audit write
  to the owning `moneyAudit.service.js` within the same transaction.
- **FR-50a guard**: `settlement.service.js` deliberately does NOT require
  `disputes.service.js` (would create a circular require with
  `disputes.service.js` → `settlement.service.js` for the complaint-window
  setting). Instead `payout.service.releasePayout()` reads the resolved
  amount via `disputes.service.getResolvedResolutionAmount()` and passes it
  into `settlement.service.calculateSettlement()` as a parameter.
- **FR-77b payment webhook inbox**: `escrowPayments.service.js` resolves the
  optional payment link through its payments-table ownership, then delegates
  the webhook inbox insert and transactional `payment-webhooks` enqueue to
  `lib/queue.js`. Its Stage 5b consumer owns webhook, capture-ledger,
  system-expiry-refund-request writes; it delegates money-audit writes to
  `moneyAudit.service.js` and calls exported
  transaction-aware operations in `orders.service.js`,
  `reservations.service.js`, `listings.service.js` and `users.service.js` for
  those owners' tables and canonical money-row locking.
- **FR-69 manual two-Admin refunds**: `escrowPayments.service.js` owns manual
  refund writes, balance aggregation, expiry, audit events, transactional
  refund-job enqueue, and safe Admin queue/detail reads. The reads are exposed
  through the Admin-only `refund.view` permission and do not include provider
  identifiers. `users.service.js` consumes the request/decision step-up
  grant in that transaction. `payout.service.js` owns the legacy payout-state
  lookup and its manual release path checks the escrow owner's open-refund
  guard after locking the payment row. `sellerPayouts.service.js` supplies the
  transaction-aware initiated/paid status used to block refunds against unpaid
  payouts and audit refunds after payment. The escrow guard blocks payout while
  a manual request is requested, approved, pending or retryable-failed; it does
  not use an order exception. Orphan-job reconciliation retries approved manual
  refunds only; it never enqueues a still-requested manual refund. A refunds
  queue job gets up to five retries after its initial attempt (`retryLimit: 5`);
  the six total failed attempts count toward the refund cap. pg-boss uses
  `min(retryDelayMax, retryDelay * (2^n / 2 + (2^n / 2 * random)))` seconds,
  where `n = min(16, retryCount + 1)`; with a 1-second base and a 300-second
  maximum, a real worker measures roughly 30 seconds between attempts, so the
  six attempts take about 150 seconds total. At six failures the refund appears in
  Needs attention, where an Admin can request another retry. The worker
  also requires `delivery.service.js` so its transaction-aware manual-refund
  completion listener can resolve `order_exceptions` through the table owner.
- **Notifications**: every other service just does
  `eventBus.emit(events.SOMETHING, payload)` and knows nothing about
  `notifications.service.js`. That file is the only listener; it resolves
  the recipient user id(s) itself (see its `registerListeners()`). Its
  listeners are registered as a **require-time side effect** — `app.js`
  requires it explicitly so this isn't hidden.
- **FR-51 refund notifications**: `escrowPayments.service.js` emits committed
  manual and system refund status changes through the event bus. The
  notification listener reads the owning refund/order rows; successful manual
  and system refunds notify buyer and seller with the stored amount, rejected
  manual requests notify only the buyer with amount-free wording, and failed or
  expired manual refunds create no notifications. Refund/status keys deduplicate
  retries.
- **Availability projections (FR-63, FR-73, FR-80a)**:
  `availability.service.js` is the shared source for active-reservation,
  paid-reservation and legacy-order SQL predicates. `discovery.service.js`,
  `listingSearch.service.js`, `pageSnapshots.service.js`, `orders.service.js`,
  `listingRevisions.service.js` and `listings.service.js` reuse those fragments.
  Buy and legacy order transitions increment `listings.search_version` and
  transactionally enqueue the existing projection queues; expiry is read by
  comparing indexed `reserved_until` with database `now()`.
- **`admin.service.js`** owns no tables and should stay that way. If you
  catch yourself writing a SQL query in this file, the logic belongs in the
  owning module's service file instead — `admin.service.js` only calls
  straight through. It does NOT check permissions: those live on each
  route in `routes/admin.routes.js` (`requirePermission()` against
  `lib/roles.js`), per `rules.md` Section 5.
- **`platform_settings`** (owned by `settlement.service.js`) is really
  global app config, not just commission settings. `users.service.js`
  reads `high_value_threshold_pkr`, `disputes.service.js` reads
  `complaint_window_days`, `payout.service.js` reads `payout_hold_days` —
  all via `settlement.getSetting(key)`.

## Corrections vs. earlier discussion (so you don't get confused by old chat context)

- FR-41a (cash-remittance reconciliation) lives in `payments.service.js`
  (on the `cod_collections` table), not `delivery.service.js` — confirmed
  against schema.sql's actual column placement.

## Authentication foundation and dependency rationale

- `authValidation.js` validates and allowlists registration/login inputs at the
  route boundary. `passwordHashPool.js` runs both Argon2id hash and verify calls
  in bounded Node worker threads; it rejects saturation as HTTP 503.
- `argon2@0.45.1` is pinned exactly. The upstream package supports Argon2id and
  PHC hashes, declares Node `>=16.17.0` (compatible with this project's Node
  `>=22.12.0`), and the stable release was published more than 14 days before
  this task. Native work stays inside the bounded worker pool. Upstream:
  [node-argon2 v0.45.1](https://github.com/ranisalt/node-argon2/tree/v0.45.1).
- `db/migrations/003_auth_foundation.sql` adds session-family, email-code,
  password-reset, and encrypted staff-TOTP persistence plus user timestamps.
  Password reset, staff TOTP login, and one-time admin bootstrap consume these tables in Phase 0.
- `npm run password:benchmark` selected 65,536 KiB / time cost 3 / parallelism
  1 at 213 ms median on this development machine. Re-benchmark on the production
  host; the worker-pool cap remains provisional.
- Email verification persistence is owned by `users.service.js`. Codes are
  HMACed with the JWT secret; queued email content uses AES-GCM with
  `EMAIL_QUEUE_ENCRYPTION_SECRET`. The worker consumes the `email` pg-boss queue.
  The explicit fake sender is opt-in; no live provider implementation is selected.

## Files outside src/ — what they're for

- `specs.md`, `schema.sql` — bundled at repo root (not just referenced) so
  this repo is self-contained; agent.md's table above is the index into
  both, but read the actual FR text / column definitions in these files for
  anything the table doesn't cover.
- `rules.md` — the standing behavioral rules (spec/ownership/testing/commit
  discipline). Read it alongside this file, not instead of it.
- `security.md` — the security checklist (checkbox rows, each with what
  enforces it and its verified status today). `rules.md` Section 9 makes it
  binding. Several rows currently FAIL on the existing code — they are the
  honest list of what's unsafe, not a to-do you can skip.
- `Phases.md` — the build order: backend and frontend tracks in parallel, a
  gate per phase, the escrow decisions, external dependencies. Read its
  "Current phase" line and work only on that phase's rows.
- `MASTER_PROJECT_CONTEXT.md` — the full project state: architecture, what is
  built vs planned, decisions register, verification results.
  `DEVELOPMENT_HANDOFF.md` — how a new Claude conversation resumes from here.
- `AGENTS.md` — the implementer rules Codex reads automatically; `WORKFLOW.md` — the
  loop between the human, the Claude window and Codex, and the review checklist.
- `.gitattributes` — forces LF line endings (the git hooks break with CRLF).
- `db/migrate.js`, `db/seed.js` — see README.md "Setup". `db/seed.js`
  specifically seeds `platform_settings` — skipping it means
  `settlement.getSetting()` throws `NotFoundError` for several functions
  across users/disputes/payout/settlement.
- `test/unit/`, `test/smoke/` — Jest. `test/unit/disputes.service.test.js`
  and `test/unit/settlement.service.test.js` are the template for testing a
  DB-touching function via a mocked `db.service.js` — copy that pattern
  when you add real logic to a module that doesn't have tests yet.
- `hooks/` — `commit-msg` and `pre-commit` git hooks enforcing the commit
  rules in `rules.md` Section 8; `hooks/lib/fr.js` holds the pure logic,
  shared with `test/unit/specs-checkboxes.test.js` so the hook and the test
  can't drift apart.
- `.env.example` — copy to `.env`; package scripts load it using Node's
  `--env-file-if-exists`. Direct `node` invocations must pass an env-file flag
  or use exported environment variables.

## Known gaps to close before this is production-ready (not hallucinated as "done")

- **Authentication implementation is complete for confirmed Phase 0 buyer/staff flows.** Login verifies Argon2id and the required email/TOTP factor; durable rotating sessions, reset, current suspension checks and one-time TOTP admin bootstrap have tests. Live provider, Redis and deployment checks remain pending. Seller factors and step-up are implemented; recovery and passkey fallback remain parked in `open-questions.md`. Argon2id, bounded hashing, Redis limiters,
  and Phase 6 WAF deferral are owner-approved for Phase 0.
- **No `dotenv` wired in.** `.env.example` documents the required vars but
  nothing in `src/server.js` actually loads a `.env` file — either add
  `require('dotenv').config()` there or rely on real env vars being
  exported some other way.
- **`lib/roles.js` is missing a few permissions** that route files had to
  reference: `catalog.manage` (used a stand-in Admin-only gate in
  `catalog.routes.js`) and `payout.force_release` (`payout.routes.js` and
  `settlement.routes.js` reuse `user.suspend` as an Admin-only stand-in).
  Add these properly instead of leaving the stand-ins in place.
- **FR-32b** (bag/checkout single-item-at-a-time) is not enforced anywhere
  — `orders.service.checkoutFromBag()` has a TODO instead of a guess, since
  specs.md doesn't say precisely what's constrained (one bag entry total
  per buyer? one in-progress checkout at a time? something else?).
- **FR-59** (advertising/analytics) has no real implementation —
  `admin.service.getAdvertisingOverview()` is a placeholder; schema.sql
  itself notes `ad_campaigns` isn't modeled yet.
- `payout.service.checkAndReleaseDuePayouts()` is written to be called by a
  cron/worker — nothing schedules it yet. `payout.routes.js` exposes it as
  a POST route ONLY for manual testing during development.
- **Migration runner foundation:** `db/migrate.js` uses pinned
  `node-pg-migrate@9.0.0` (Node.js >=20.11.0). It fits this plain-`pg`
  PostgreSQL project: it tracks ordered SQL migrations and provides the
  PostgreSQL advisory lock without introducing an ORM. Ordered SQL migrations,
  migration history, transactional application and an advisory lock. A
  legacy schema is never replayed by normal migration; `npm run
  db:migrate:baseline` checks expected tables, columns and enum labels and
  records the initial migration without changing application rows.
  `schema.sql` is generated with `npm run db:generate-schema`; check it with
  `npm run db:check-schema`. This is the runner foundation, not the full
  FR-79b gate: expand/switch/contract reviews, concurrent-index handling,
  worker backfills and old/new application compatibility checks remain.
- **FR-79c partial:** the web pool is bounded and has connection, statement,
  idle-transaction and lock timeouts; pool-acquisition timeouts map to 503.
  PgBouncer and deployed transaction-pool verification remain Phase 6 work.
- Queue integration tests passed on 2026-10-20 against the owner-specified
  `testing_only` database after verifying its PostgreSQL service identity and
  the unchanged destructive-test guard. They cover durable enqueue, rollback,
  FIFO, retry and terminal dead-letter listing. Do not mark FR-77/77a/77d complete
  without reviewing all acceptance criteria. The Phase 0b selection is pinned
  to pg-boss 12.38.0; see `Phases.md` and `open-questions.md` for the stage-only
  FR-77f resolution and open deployment verification.
- Redis is connected by the web and worker entry points; cache and rate-limit
  consumers are not implemented in this stage yet. Scheduled job processing is
  enabled in the worker but no Phase 0b recurring job is registered.
- **FR-77c observability is partial.** The admin queue-health response exposes
  queue depth, oldest ready-job age, created/completed/terminal-failure deltas,
  dead-letter count, and request ID correlation on HTTP-enqueued jobs. Retry
  attempt rate is not tracked: pg-boss's persisted deltas count terminal
  failures, not retry attempts. Payment/reservation reconciliation sweeps and
  external-service rate limits remain tied to their later feature phases.
- **Discovery decision:** FR-24 city filtering uses the seller's registered
  `users.city_id`; no listing-level city is introduced (owner decision,
  2026-10-22). The Phase 3 PostgreSQL suite must be rerun with the guarded
  `TEST_DATABASE_URL`; see `PHASE3_GATE_REPORT.md`.
- **Schema/code mismatch audit:** see [`SCHEMA_CODE_AUDIT.md`](SCHEMA_CODE_AUDIT.md)
  for the full service-SQL comparison, classifications, evidence, passing
  regression tests, and remaining expected-failure probes. Phase 0a-2a repaired
  the audited users/catalog SQL covered there; other phase rows remain unfixed.
  The unit tests mock `db.service`, so use the real-Postgres integration harness
  before trusting SQL behavior.
- **FR-15a measurement definitions:** migration `006_measurement_field_lifecycle.sql`
  adds `required` and `is_active`. Catalog editing is additive/update-based;
  referenced omitted definitions are retired, and listing creation locks the
  sub-category while enforcing active required fields. The real-Postgres
  regression tests are in `test/integration/known-mismatches.test.js`.
- **Real-Postgres integration harness:** set `TEST_DATABASE_URL` to the
  specifically owner-approved `testing_only` database, or a disposable
  PostgreSQL database whose decoded name contains `test` as a complete
  underscore-/hyphen-delimited token (`poshaak_test`, not `latest` or
  `poshaak_prod`). By default only `localhost`, `127.0.0.1`, and `::1` are
  accepted. Remote test databases require the explicit
  `TEST_DATABASE_ALLOW_REMOTE=1` override; treat that as permission to run the
  destructive harness against the named remote test database. Unix-socket URLs
  are unsupported. Before any connection or SQL, global setup validates both
  database name and host.
- **Integration schema-reset lock:** a lock-holder child process acquires a
  PostgreSQL session advisory lock on one dedicated live `Client` connection
  before the setup pool can drop `public`. A second run fails fast before reset
  if that lock is held. Jest global setup and teardown do not share a connection:
  setup writes a random-token localhost control endpoint to a temp state file;
  global teardown asks that child to close its client, which releases the lock,
  then waits for the state file to disappear. Setup failures release/terminate
  the exact child it started. Plain `npm test` ignores integration tests and
  does not connect to PostgreSQL.
- **Escrow replaces COD (decided 2026-10-13); `specs.md` was revised on
  2026-10-14, but the CODE and `schema.sql` still describe COD.** Modules 7
  (payments), 9a (payout hold) and 10 (settlement), `cod_collections` and the
  COD-era `delivery`/`orders` behavior are rewritten in Phases 4–5
  (`Phases.md`). Don't extend any COD path (`cod_collections`,
  `confirmCodCollection`, cash reconciliation).
- **Express 5 specifics.** Async errors reach the error handler without a wrapper;
  `req.body` is `{}` for body-less requests only because of a one-line shim in
  `app.js` (Express 5 leaves it undefined). Library, data-access and load
  conventions: `rules.md` Section 12.
- **Security gaps are tracked in `security.md`**, not here (auth is
  unbuilt, authorization holes on payments/delivery routes, response and
  error leaks, no helmet/CORS/rate limiting).
- **Git hooks are local-only.** `--no-verify` skips them and there is no CI,
  so a bypass is not caught anywhere. They also assume this folder is the
  repo root (`specs.md`/`test/` at the top level) — if the repo root ends up
  being a parent folder, the paths in `hooks/pre-commit` need adjusting.
  "One commit per FR" (rules.md Section 8) is not enforced at all.
- **Test coverage is partial by design** — it proves the FR-45a/FR-50a
  guards, the FR-05a permission matrix, and the mocked-db pattern; most
  `modules/*.service.js` functions have no test yet. Extend as you build
  out real logic, don't treat "tests exist" as "this module is covered."
# Phase 2 media dependency note

`sharp@0.35.5` is pinned exactly because the Phase 2 media worker must decode
JPEG/PNG uploads, strip embedded metadata through re-encoding, and produce
WebP variants. The npm package page reported publication more than 14 days
before selection (2026-10-23). Backend production dependency audit after
installation reported zero vulnerabilities. No cloud storage provider code is
included; local-disk and explicit development fake adapters are the only
implementations.

# Frontend design and dependency note

The frontend uses native pathname routing with React `lazy()` and dynamic
imports, so no router dependency is needed and protected account, seller, and
moderation screens are not part of the public-route startup graph. Public route
gzip size is checked against a 200 KB ceiling after each production build.

`@fontsource-variable/dm-sans@5.2.8` and
`@fontsource-variable/playfair-display@5.2.8` are exact-pinned to self-host the
two design-system families. Both releases were published 2025-09-17, well over
14 days before selection, and carry the SIL Open Font License 1.1. The frontend
loads only each Latin variable WOFF2 subset, declares `font-display: swap`, and
uses no third-party font CDN. These are static asset packages with no runtime
Node requirement; frontend builds use the project's Node 22.12+ baseline. Their
production dependency audit is run in CI with `npm audit --omit=dev`.
