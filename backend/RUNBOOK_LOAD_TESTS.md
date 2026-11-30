# Load Test Runbook

## Purpose

Run staging-only k6 load tests for browse, search and listing detail behavior.

## Who

Owner or an authorized staging operator.

## Targets

- Browse p95 under 500 ms.
- Search p95 under 300 ms.
- HTTP error rate under 1%.
- Cache hit ratio over 90% for cacheable public pages.

## Never production

Do not run these scripts against production, with real payments, authenticated
sessions or write/webhook paths. They send unauthenticated GET requests only.

## Run

On Windows, install k6 from the official k6 documentation and verify:

```powershell
k6 version
```

Run the smoke script:

```powershell
k6 run -e STAGING_BASE_URL=https://staging.example.test backend/loadtests/smoke.js
```

Run the browse/search ramp:

```powershell
k6 run -e STAGING_BASE_URL=https://staging.example.test backend/loadtests/browse-search.js
```

## Before running

The scripts do not set `X-Forwarded-For` or attempt to bypass rate limits.
Raise `RATE_LIMIT_SEARCH_IP_MAX` and `RATE_LIMIT_WINDOW_SECONDS` for the
staging load-test source IP, or run from an allow-listed address. The
allowlisted host can be set with `LOAD_TEST_ALLOW_HOST` for an exact hostname
match. Never use `X-Forwarded-For` to spoof a client.

## Cache signal

The discovery cache policy sets `Cache-Control` for cacheable public responses,
but the application does not currently expose a documented cache-hit header or
guaranteed `Age` header. The scripts check `Cache-Control` presence rather than
inventing a cache-hit ratio signal. Cache-hit ratio measurement is a gap.

## Read output

Compare k6 thresholds for browse p95, search p95 and `http_req_failed`. Search
latency above 300 ms triggers the FR-80 upgrade: review search indexes and
`src/modules/discovery.service.js`, then rerun staging tests.

## Sources

- `backend/src/routes/discovery.routes.js`
- `backend/src/middleware/rateLimit.js`
- `backend/src/middleware/cachePolicy.js`
- `backend/src/config.js`
- `backend/.env.example`
- `backend/loadtests/guard.js`
