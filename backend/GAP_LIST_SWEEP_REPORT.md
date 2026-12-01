# Prototype gap-list sweep and proposed-tick review

## Scope and guardrails

This sweep covers all 25 unchecked items under **Prototype gap-analysis action items** in `specs.md` and all 60 candidate rows under **Proposed ticks (owner decides)** in `PHASE6_LAUNCH_READINESS_REPORT.md`. The source checkboxes were not changed. A test-title match is evidence to inspect, not authority to mark a requirement complete. Duplicate FR IDs in different source sections remain separate review rows.

## Prototype gap list: raw inventory and disposition

| Source line | Raw source item | Classification and next action |
|---|---|---|
| `specs.md:303` | Replace the legacy fixed-price "Add to bag" path with login-gated Buy and a “checkout opens soon” screen; no reservation/payment before Phase 4. Frontend tests cover guest redirect and signed-in checkout state, but these tests do not name an FR code. | **Superseded.** Phase 4 escrow/hosted checkout is the current flow; do not reintroduce a pre-payment placeholder. Review current Buy/checkout separately against FR-60a/FR-63. |
| `specs.md:304` | Remove Card/Wallet payment option from checkout (COD-only). **(SUPERSEDED by escrow — replace the payment step with the gateway's hosted checkout, FR-60a)** | **Superseded.** The row itself states the owner-approved replacement. No COD-only implementation. |
| `specs.md:305` | Add login gates to Favorite and Chat; offers remain hidden while `OFFERS_ENABLED` is off. The Buy login-return path has named frontend tests; database-backed Favorite/Chat gates still need the guarded integration rerun. | **Partial.** Login-gated favorite/conversation routes exist; the source itself records a missing guarded integration rerun. Verify the signed-in/guest UI and database-backed authorization before any completion claim. Offers remain gated by the current decision. |
| `specs.md:306` | Trim seller card to display alias, rating and join date only, per the 2026-10-22 owner decision. Current backend tests assert the superseded no-alias output; resolve before ticking. | **Decision conflict.** The prototype note, FR-27a, and the dated seller-card decision do not consistently state the same public fields. The owner decision in `open-questions.md` is authoritative; reconcile `specs.md` and its test before proposing a checkbox change. |
| `specs.md:307` | Rework reviews to two-way (buyer↔seller), entry point only from completed Orders page (currently one-directional, reachable from product page). | **Partial.** Two-way review service/tests exist, but the completed-Orders-only entry point is not established by that evidence. Verify both role directions and entry-point eligibility. |
| `specs.md:308` | Add Kids' as a third main category with its own sub-categories. | **Missing.** No approved category implementation or test evidence was found in the Phase 6 inventory. Owner/product decision is needed before adding catalog values. |
| `specs.md:309` | Replace Condition dropdown (Like New/Excellent/Good) with real Condition/Type set: Brand New, Pre-Owned, Custom-Made, Replica (+ disclosure field on Replica). | **Implemented with focused evidence.** The current condition/type catalog and replica-disclosure coverage are represented by FR-13/FR-14/FR-15 tests; keep the prototype wording as historical context, not a new task. |
| `specs.md:310` | Add structured per-sub-category measurement fields to the Sell form. | **Partial.** Admin-managed measurement definitions and listing storage exist; end-to-end seller rendering/validation for every sub-category is not demonstrated by the prototype row. Verify required values and existing-listing compatibility before closure. |
| `specs.md:311` | Add fabric/material, brand, color, embellishment/handwork fields to the Sell form. | **Partial.** Listing attribute storage supports structured values, but the complete set of seller form fields and category-specific validation is not proven by a persistence test alone. |
| `specs.md:312` | Add authenticity-evidence upload step + Verified badge display on ProductCard/Product detail. | **Partial.** Evidence upload and Admin badge controls exist; the full seller upload-to-public ProductCard/detail workflow is not evidenced as complete. Verify permissions, presentation, and badge-review criteria. |
| `specs.md:313` | Reframe `/verification` screen: explain temporary registered-email verification for high-value listings; it is not a legal-identity check or blanket signup requirement. | **Partial.** Email verification exists, but the complete explanatory content and high-value listing context require a UI review; do not describe it as legal identity verification. |
| `specs.md:314` | Rework payout field into explicit Bank vs. Mobile Wallet (Easypaisa/JazzCash) choice. | **Implemented with focused evidence.** Current payout details distinguish supported bank and wallet methods; verify the UI labels and masked projections, not just stored enum values. |
| `specs.md:315` | Build payout-hold/dispute-window UI (buyer "report an issue" action + admin/ops HELD view with countdown and open-dispute flag). | **Partial.** Shared payout holds and Admin held-funds/order views exist; the full buyer action plus countdown and open-issue workflow is not demonstrated end to end. |
| `specs.md:316` | Build dedicated seller-application review sub-tab inside Admin → Users (approve/reject + reason + resubmission tracking). | **Partial.** Seller-application review endpoints and queue behavior exist; the exact sub-tab placement and complete resubmission tracking need a UI/source review before closure. |
| `specs.md:317` | Add order cancellation action to Buyer Orders UI (pre-dispatch only). | **Partial.** Server-side cancellation/refund paths exist, but that does not prove the Buyer Orders action is present, gated to pre-dispatch, and accurately reflects the resulting refund. |
| `specs.md:318` | Expand order lifecycle states in Orders/Tracking UI to match FR-33 (currently only 4 steps). | **Partial.** Backend delivery state transitions and order detail exist; verify the buyer/seller tracking presentation against all current FR-33 states. |
| `specs.md:319` | Add seller-facing net-payout visibility (currently only gross Sales/Revenue shown) — split into Held vs. Released. | **Implemented with focused evidence.** Seller order earnings/payout summary and held-funds state have named FR-49/FR-65 coverage. Confirm the UI remains role-scoped. |
| `specs.md:320` | Build the two-factor login flow: email code for ordinary buyers (FR-83a); passkeys are deferred to the end-of-phases review (FR-83b). | **Partial / explicitly scoped.** Buyer email second-factor and seller/Admin authenticator flows exist; passkeys remain deferred and must not be added or represented as complete. |
| `specs.md:321` | Sell form: photo upload enforcing 3–6 photos with labeled required slots (Front, Back, Other) and up to three optional slots; moderators confirm each required photo matches its label (FR-74/FR-74a). | **Partial.** The backend accepts the three required labels and three optional slots and caps at six; the full seller form and moderator slot-confirmation workflow still need an end-to-end check. |
| `specs.md:322` | Optional video and voice-story sections are deferred to the end-of-phases review (FR-75–FR-76a); do not add these sections in the current phase plan. | **Deferred.** Keep excluded from this launch work and carry the decision to the end-of-phases review. |
| `specs.md:323` | Search: newest / price low→high / price high→low / relevance (query only); minimal approved suggestions and browser-only recent searches (FR-80c/e). Popularity, trending and “did you mean” are deferred. No named frontend behavior test currently covers the full set. | **Partial.** Core search and recent-search behavior exist; the complete frontend sort/suggestion set lacks named end-to-end evidence. Popularity, trending, and “did you mean” remain deferred. |
| `specs.md:324` | Listing page: status behavior, Sold banner and similar items; content/status freshness uses FR-73a. Version-pointer caching and video playback are not in the approved scope. Existing unit tests cover backend sold-item selection and frontend sold/removed rendering, but the PostgreSQL rerun is pending. | **Partial.** Status rendering and related-item selection are tested, but the cited PostgreSQL rerun remains a stated gap. Do not expand scope to version-pointer caching or video. |
| `specs.md:325` | Bag/checkout: reserved-listing state with a payment-window countdown (FR-63). | **Implemented with focused evidence.** Reservation, expiry, and server-time behavior have FR-63 coverage; verify visible countdown behavior separately from backend state. |
| `specs.md:326` | Frontend delivery: route-level code splitting, no admin code in the public bundle, public JS budget, self-hosted subset fonts (FR-81d). | **Partial.** Bundle separation/budget and route splitting are covered by build checks; self-hosted font and full deployment behavior need final artifact/host verification. |
| `specs.md:327` | Ignore/do not build against: `verified_boutique_landing_sana_boutique`, `boutique_onboarding_hub_poshak`, `poshak_design_system/DESIGN.md`, `stitch-reference/`. The prototype's wired `styles.css` theme (deep green / cream / gold, Playfair Display + DM Sans) is the FINAL design system. | **Governance instruction.** Preserve the prohibition and approved design system; this is not a feature checkbox or permission to copy excluded assets. |

## Proposed checkbox candidates: re-review

The following are all 60 entries from the Phase 6 report's owner-review table (including repeated IDs from separate source sections). The former inventory was generated from primary-code test-title matches. Re-review outcome: **none is authority to edit a checkbox**; keep each unticked pending assertion-level confirmation and the owner's explicit decision. “Candidate” means only that the named test title is relevant enough to review, not that the whole requirement has passed.

| # | Row ID | Re-review disposition |
|---:|---|---|
| 1 | FR-02 | Hold: second-factor challenge test does not alone establish the complete authentication/session-management row. |
| 2 | FR-05a | Hold: the named access test covers Admin/Moderator dispute permissions, not every Moderator permission boundary. |
| 3 | FR-07b | Candidate retained: queue identity resolution is directly relevant; confirm the specified Admin → Users sub-tab and resubmission behavior. |
| 4 | FR-13 | Candidate retained: fixed condition-type test is narrowly aligned; confirm current values match the complete row. |
| 5 | FR-14 | Hold: combined creation test covers several requirements and is not isolated proof of every FR-14 clause. |
| 6 | FR-15 | Candidate retained: title validation and retired-field rejection align with the row; verify create and update paths as specified. |
| 7 | FR-15b | Hold: shared creation test also covers FR-14/FR-15; inspect assertions for every replica-disclosure condition. |
| 8 | FR-16 | Hold: persistence of image URL/order does not prove upload validation, storage privacy, or public rendering. |
| 9 | FR-17 | Hold: evidence persistence alone does not prove upload authorization and all evidence-type rules. |
| 10 | FR-18 | Hold: badge metadata test does not settle the separate badge criteria and review decision. |
| 11 | FR-19 | Hold: three-photo submission does not prove all moderation requirements or photo-slot semantics. |
| 12 | FR-19a | Candidate retained: approval state/reviewer/timestamp match the named behavior; verify rejection and resubmission remain distinct. |
| 13 | FR-20 | Candidate retained: supported edits/system-controlled field rejection align; inspect the full editable-field allowlist. |
| 14 | FR-21 | Candidate retained: rejection reason/reviewer behavior aligns; confirm invalid transitions are rejected. |
| 15 | FR-21a | Candidate retained: rejected-only resubmission and visible reason align; confirm the complete lifecycle. |
| 16 | FR-22a | Hold: favorite auth/idempotency/pagination test also names FR-26 and may not cover every discovery requirement. |
| 17 | FR-24 | Candidate retained: inclusive filters and zero minimum align; verify every filter boundary in the row. |
| 18 | FR-25 | Candidate retained: state distinctions align; ensure each public/detail route and removed state is asserted. |
| 19 | FR-27 | Hold: broad “public discovery” title does not identify which complete FR-27 clauses are asserted. |
| 20 | FR-27a | Hold: seller-card fields conflict with the dated alias decision recorded in `open-questions.md`; reconcile source-of-truth text first. |
| 21 | FR-27b | Hold: two-way review title does not prove the completed-Orders-only entry point. |
| 22 | FR-32a | Hold: shared reservation Buy test includes FR-63/FR-63a; inspect each FR-32a validation assertion. |
| 23 | FR-34 | Candidate retained: seller reservation-backed read behavior aligns; verify ownership and safe-field projections. |
| 24 | FR-42 | Candidate retained: order-party/Admin access and unrelated-user 404 align; confirm every tracking route. |
| 25 | FR-43 | Hold: shared summary test also names FR-61/FR-62; confirm all FR-43 eligibility clauses. |
| 26 | FR-43a | Candidate retained: blank reason/evidence validation aligns; inspect whether every listed malformed case is asserted. |
| 27 | FR-43b | Candidate retained: evidence validation aligns; inspect all limits and no-write guarantees. |
| 28 | FR-43c | Candidate retained: other-seller counter-evidence denial aligns; verify same-seller and Admin cases separately. |
| 29 | FR-44 | Candidate retained: status filter/cursor pagination aligns; confirm ordering and cursor edge cases. |
| 30 | FR-45 | Hold: dispute queue/timeline test spans FR-44/FR-56 and is not proof of all FR-45 behavior. |
| 31 | FR-41 | Candidate retained: Admin-only legacy logging and reservation-backed rejection align; verify permitted legacy states. |
| 32 | FR-45b | Candidate retained: delivery-started hold behavior aligns; confirm configured duration and transaction/audit assertions. |
| 33 | FR-45c | Hold: the report records a fire-and-forget pause gap and no multi-instance/PgBouncer deployment proof. |
| 34 | FR-46 | Candidate retained: reservation commission snapshot is directly relevant; confirm fee base and immutability. |
| 35 | FR-46a | Candidate retained: item-price-only commission calculation aligns; verify rounding and boundary cases. |
| 36 | FR-47 | Hold: shared Buy snapshot test names FR-46/FR-47; inspect the complete settlement calculation and stored values. |
| 37 | FR-48 | Candidate retained: two-Admin approval test aligns; verify threshold, self-approval denial, and step-up requirements. |
| 38 | FR-49 | Hold: seller earnings/held-funds test does not alone prove all net-payout summary behaviors. |
| 39 | FR-50 | Candidate retained: Admin commission route test is relevant; confirm validation, authorization, and audit behavior. |
| 40 | FR-50a | Candidate retained: succeeded partial-refund commission/seller-net effect aligns; inspect item/delivery split cases. |
| 41 | FR-51 | Hold: reminder concurrency/milestone test does not prove all notification events and delivery channels. |
| 42 | FR-56 | Candidate retained: dispute queue/timeline test is relevant; verify buyer/seller/Admin identity redaction and Moderator limits. |
| 43 | FR-60a | Candidate retained: public delivery-city behavior is relevant; confirm inactive/unknown city distinctions. |
| 44 | FR-62 | Candidate retained: buyer safe order reads align; confirm every response projection and ownership case. |
| 45 | FR-65 | Hold: dispute-resolution payout test does not prove all manual-payout rules or unresolved outcomes. |
| 46 | FR-70 | Candidate retained: orphan inbox/refund reconciliation aligns; verify idempotency and manual-request approval distinctions. |
| 47 | FR-72e | Candidate retained: detail metadata without state mutation aligns; confirm no event/audit side effect. |
| 48 | FR-77 | Hold: queue durability/worker guarantees are broad; a title match does not establish operational recovery guarantees. |
| 49 | FR-77a | Candidate retained: orphan refund reconciliation without pre-approval enqueue aligns; verify all relevant queue paths. |
| 50 | FR-77c | Candidate retained: backlog age/dead-letter reporting aligns; verify health failures and empty-queue behavior. |
| 51 | FR-77d | Candidate retained: notification listeners enqueue durable jobs; verify all event types and idempotency. |
| 52 | FR-80a | Candidate retained: expiry-aware search aligns; verify database-time behavior at the stated boundaries. |
| 53 | FR-81a | Hold: shared page-snapshot test also names FR-82b and may not cover every FR-81a cache/SEO clause. |
| 54 | FR-82b | Hold: shared page-snapshot test does not alone establish all FR-82b requirements. |
| 55 | FR-83d | Candidate retained: concurrent single-use email-code test aligns; verify expiry, invalidation, and attempt limits separately. |
| 56 | FR-83l | Candidate retained: seller payout disbursement eligibility aligns; confirm all recovery and account-state conditions. |
| 57 | FR-85 | Candidate retained: configured delivery fee/server snapshot behavior aligns; verify display-before-payment and fee snapshot. |
| 58 | FR-74 | Hold: three-photo submission does not prove watermark artwork, variant regeneration, or the complete media requirements. |
| 59 | FR-63 | Candidate retained: database-time reservation and sold-wins behavior aligns; verify buyer-visible countdown separately. |
| 60 | FR-60a | Candidate retained as a separate gap-list row: same FR ID as #43, but preserve this duplicate source entry and its own owner decision. |

No checkboxes in `specs.md`, `security.md`, or `Phases.md` were changed. Evidence gaps and owner decisions remain open as stated above.

## Watermark implementation and route inventory

The current upload pipeline only schedules a newly uploaded image. The worker dispatches one image ID to `processListingImage`; the service refuses ready rows because it only claims pending, failed, or processing states. The route inventory contains no regeneration endpoint, and no operator CLI was found. Therefore, existing public variants cannot currently be regenerated through an operator-runnable path.

```text
backend/src/modules/media.service.js:15:function watermarkSvg(width, height) {
backend/src/modules/media.service.js:42:async function transformImage(input, sharpFactory = require('sharp')) {
backend/src/modules/media.service.js:56:      .composite([{ input: watermarkSvg(size.width, size.height), gravity: 'southeast' }])
backend/src/modules/media.service.js:59:  variants.social = await sharpFactory(input, { limitInputPixels: 40_000_000 }).rotate()
backend/src/modules/media.service.js:61:    .composite([{ input: watermarkSvg(1200, 630), gravity: 'southeast' }]).webp({ quality: 82 }).toBuffer();
backend/src/modules/media.service.js:66:async function processListingImage(imageId) {
backend/src/modules/media.service.js:69:     WHERE id = $1 AND processing_state IN ('pending', 'failed', 'processing')
backend/src/modules/media.service.js:76:    const outputs = await transformImage(input);
backend/src/modules/media.service.js:125:      await queue.enqueue(queue.QUEUES.MEDIA, { listingImageId: inserted[0].id }, {
backend/src/routes/media.routes.js:9:router.post('/listings/:id/images', requireAuth, dailyUploadLimit, async (req, res) => {
backend/src/routes/media.routes.js:19:router.get('/images/:id/:variant/:hash.webp', async (req, res) => {
backend/src/routes/media.routes.js:26:router.get('/moderation-images/:id/:variant/:hash.webp', requireAuth, requirePermission('listing.review'), async (req, res) => {
backend/src/routes/media.routes.js:33:router.get('/private', async (req, res) => {
backend/src/routes/media.routes.js:40:router.get('/images/:id/original-url', requireAuth, async (req, res) => {
backend/worker.js:158:      QUEUES.MEDIA,
backend/worker.js:160:      withQueueFailureCounter(async ([job]) => media.processListingImage(job.data?.listingImageId))
backend/test/unit/media.service.test.js:19:  test('FR-74b: placeholder watermark is explicit and replaceable', () => {
backend/test/integration/media.test.js:35:      await media.processListingImage(uploaded.body.id);
backend/Phases.md:488:placeholder watermark step is approved; final brand artwork is still needed.
```

## Watermark and evidence sources

- `backend/specs.md` — raw 25-row prototype gap list and FR-74 requirements.
- `backend/PHASE6_LAUNCH_READINESS_REPORT.md` — original 60 proposed-tick entries and candidate test titles.
- `backend/open-questions.md` — dated seller-card and watermark decisions.
- `backend/RUNBOOK_MEDIA_WATERMARK.md` — current regeneration gap and owner/engineering steps.
