# Public media watermark runbook

## Purpose

Describe the current placeholder watermark and the safe path to final artwork. This is not a regeneration procedure: the application currently has no operator-runnable way to regenerate every already-ready public variant.

## Who

- The owner approves the final artwork and its use.
- An engineer implements and tests an idempotent bulk reprocessing path before any existing media is regenerated.
- An operator runs that reviewed path only after it exists and has been verified in a non-production environment.

## Steps

1. **Owner:** record the approved artwork file, approval date, and brand usage decision. Final artwork: **owner fills**. Approval record: **owner fills**. Until approved, keep the current replaceable `POSHAAK` placeholder; do not invent or substitute a new mark.
2. **Operator:** understand the current behavior before changing anything. New uploads retain a private original and enqueue a media job; the worker creates thumbnail, medium, large, and social WebP variants with a watermark. Public URLs are immutable and content-hashed.
3. **Operator:** do not try to regenerate ready images by changing `listing_images.processing_state` directly or by overwriting stored objects. `processListingImage` only claims `pending`, `failed`, or `processing` rows. The upload route only creates a new image and is not a reprocessing endpoint.
4. **Engineer:** before a final-artwork rollout, add a reviewed operator command or admin-only job that enumerates ready images, schedules idempotent processing from each private original, preserves the current public variant until the replacement succeeds, records progress/failures, and supports a bounded retry. This mechanism does not currently exist.
5. **Engineer/operator:** test the new mechanism on a non-production copy, confirm each output variant uses the approved artwork, compare image counts and failures, verify old immutable URLs remain safe, and document rollback before production execution.
6. **Owner/operator:** after deployment, run the approved backfill, monitor failed jobs and storage capacity, verify representative public and moderation variants plus private-original access, and retain the execution report. Do not claim completion until every eligible image has a successful replacement or an explicitly recorded exception.

## Verify

- Current variants are generated from private originals, metadata is removed by re-encoding, and all public variant types use the same replaceable watermark function.
- There is no bulk reprocessing command, endpoint, or job for images already in `ready` state.
- Final artwork remains an owner decision; no code or media was changed by this runbook.

## Sources

- `backend/src/modules/media.service.js` — placeholder, variant generation, upload enqueue, and `processListingImage` state guard.
- `backend/src/routes/media.routes.js` — upload, immutable public variant, moderation variant, and signed-original routes; no reprocess route.
- `backend/src/lib/queue.js` — durable media queue.
- `backend/worker.js` — media worker dispatch.
- `backend/test/unit/media.service.test.js` — placeholder watermark test.
- `backend/test/integration/media.test.js` — upload and processed-variant integration coverage.
- `backend/Phases.md` — approved placeholder and final-artwork blocker.
- `backend/open-questions.md` — owner decision record for FR-74 artwork.
- `backend/specs.md` — FR-74, FR-74a, FR-74b, and FR-74c.
