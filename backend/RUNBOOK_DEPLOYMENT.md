# Deployment runbook

Deploy the database migrator first, the backend web process second, and the worker third. Provision PostgreSQL, Redis, object storage and the frontend host before starting production processes; provision a CDN only if using a live CDN purger.

The Render free-tier configuration runs the web service from `backend/` with `npm ci --omit=dev` and `npm start`, using `WORKER_MODE=embedded` so the worker runs in the web process. Since this private R2 media setup has no CDN cache to purge, configure `CDN_PURGE_ADAPTER=live` and `CDN_PURGE_ADAPTER_MODULE=./noCdnPurger`; this explicit live adapter reports purges as skipped without network calls. Replace it with a real CDN adapter if a CDN is added later. The paid worker service remains commented in `render.yaml`; to enable it, uncomment that service and change the web service to `WORKER_MODE=separate`.

The browser uses the Vercel origin for API requests. Vercel proxies `/api/:path*` to the Render API origin before applying the SPA fallback, so deep links such as `/login` resolve to `index.html` while API paths are not captured by that fallback. Keep the refresh cookie `SameSite=Strict`; do not point browser API calls directly at Render.

For the Vercel-to-Render proxy chain, set `TRUST_PROXY_HOPS=2`. This assumes Vercel appends the client IP to `X-Forwarded-For` and Render appends the Vercel egress IP. Express then skips the trusted Render and Vercel hops and uses the client entry for `req.ip`, which is the IP rate limits key on. A lower value makes requests share a Vercel or Render proxy IP bucket; a higher value can trust a client-supplied leftmost value and permit IP spoofing. After deploy, make six wrong logins from one browser, then one from a phone on mobile data; the phone request must not be rate-limited by the browser's IP bucket.

Set `CORS_ORIGINS=https://<project>.vercel.app` for the Vercel deployment. Use the exact origin with no trailing slash or path; API POSTs include an `Origin` header, and the refresh endpoint separately checks that same allowlist.

## Environment variables

| Name | Meaning |
|---|---|
| `NODE_ENV` | Set to `production`. |
| `DATABASE_URL` | Web process PostgreSQL URL. |
| `DATABASE_URL_WORKER` | Optional worker PostgreSQL URL; falls back to `DATABASE_URL`. |
| `DATABASE_URL_MIGRATOR` | Optional migrator PostgreSQL URL; falls back to `DATABASE_URL`. |
| `QUEUE_DATABASE_URL` | Optional worker queue URL; highest queue precedence. |
| `DATABASE_SSL` | Must be `verify-full`. |
| `DATABASE_CA_CERT` | Optional PEM certificate text. |
| `REDIS_URL` | Redis URL. |
| `JWT_ACCESS_SECRET` | External access-token signing secret. |
| `CORS_ORIGINS` | Exact comma-separated allowed frontend origins; for Vercel use `https://<project>.vercel.app` with no trailing slash or path. |
| `TRUST_PROXY_HOPS` | Trusted proxy-hop count, integer 0–10. |
| `DATABASE_CONNECT_TIMEOUT_MS` | PostgreSQL and pg-boss connection timeout in milliseconds; production default 20000. |
| `SHUTDOWN_TIMEOUT_MS` | Maximum graceful-shutdown deadline. |
| `EMAIL_PROVIDER` | `resend` (default) or `brevo`; Render is configured for `brevo`. |
| `EMAIL_PROVIDER_API_KEY` | Email provider credential. |
| `EMAIL_QUEUE_ENCRYPTION_SECRET` | Email-payload queue encryption secret. |
| `STAFF_TOTP_ENCRYPTION_SECRET` | Staff TOTP encryption secret. |
| `PAYOUT_ENCRYPTION_KEYS_JSON` | Payout encryption key map. |
| `PAYOUT_ENCRYPTION_ACTIVE_KEY_ID` | Active payout encryption key ID. |
| `MEDIA_SIGNING_SECRET` | Private-media URL signing secret. |
| `CHALLENGE_PROVIDER_KEY` | Challenge provider credential. |
| `EMAIL_SENDER_ADAPTER` | Must be `provider` in production. |
| `CHALLENGE_VERIFIER_ADAPTER` | Must be `provider` in production. |
| `PUBLIC_BASE_URL` | Public frontend origin. |
| `EMAIL_FROM` | Verified sender address for the selected provider. Secret only if it contains account routing data. |
| `EMAIL_REQUEST_TIMEOUT_MS` | Email provider HTTP timeout. |
| `CHALLENGE_REQUEST_TIMEOUT_MS` | Turnstile HTTP timeout. |
| `WORKER_MODE` | `separate` (default) or `embedded` for the Render free web-only process. |
| `CDN_PURGE_ADAPTER` | Set to `live` when using the explicit no-CDN adapter on free hosting. |
| `CDN_PURGE_ADAPTER_MODULE` | Set to `./noCdnPurger` for free hosting without a CDN; replace with a live CDN adapter module if a CDN is added. |
| `MEDIA_STORAGE_ADAPTER` | `s3` in production. |
| `S3_ENDPOINT` | S3-compatible endpoint, such as Cloudflare R2 or Backblaze B2. |
| `S3_REGION` | Region; use `auto` for R2. |
| `S3_BUCKET` | Private media bucket name. |
| `S3_ACCESS_KEY_ID` | S3 credential; secret. |
| `S3_SECRET_ACCESS_KEY` | S3 credential; secret. |
| `S3_FORCE_PATH_STYLE` | `true` for compatible providers. |

On Vercel, set `VITE_API_BASE_URL=/api` and set the Build Command to `npm run build`. Vercel reads `vercel.json` before the build, so do not run the config generator as the Build Command. The committed `frontend/vercel.json` contains the production origins. To change either origin, run this from `frontend/`, then commit the generated `vercel.json` and nginx example and push:

```sh
node scripts/build-header-configs.js --api-origin https://placermarket.onrender.com --storage-origin https://453fcf977b7ddd752b15ff9c36de3a24.r2.cloudflarestorage.com --require-real-origins
node scripts/build-header-configs.js --check
```

The `--from-env` mode remains available when `API_ORIGIN` and `STORAGE_ORIGIN` are set, but it is for generating committed config before deployment, not for the Vercel Build Command. The API origin is used only by the Vercel rewrite; the browser connects to `'self'`.

Both Render and Vercel read the `engines.node` range from their respective `package.json` files. The project is pinned to Node 22 with `>=22.12.0 <23`; do not set `NODE_VERSION` by hand. The backend and frontend `.node-version` files also specify `22`.

For Brevo, configure a verified sender on a domain you own. Gmail or Yahoo sender addresses may be filtered or rejected by recipients' mail servers; a verified own-domain sender is required for reliable real-user delivery. A provider timeout can cause a retried job to send the same one-time code twice; this is acceptable because codes are single-use.

For Neon: web and worker/embedded processes use `DATABASE_URL` with the pooled endpoint. Set `DATABASE_URL_WORKER` and `QUEUE_DATABASE_URL` to the direct endpoint for migrations and queue sessions where prepared transactions or LISTEN/NOTIFY are used. Set `DATABASE_URL_MIGRATOR` to the direct endpoint for migrations. Set `DATABASE_SSL=verify-full`.

For nginx, include `frontend/deploy/nginx-security-headers.conf.example` in the HTTPS server block. The example is generated with the committed Vercel origins; regenerate and commit it alongside `frontend/vercel.json` when either origin changes.

Before deployment, run `node frontend/scripts/build-header-configs.js --check` to verify the committed Vercel config, its placeholder template, and the nginx example.

## Seed production catalog data

Run the catalog seed from a new PowerShell window on the owner's PC, with the current checkout's working directory set to `backend`. Use the direct Neon **migrator** connection URL. This command does not load `.env`; keep the URL only in this PowerShell session and close the window when finished:

```powershell
Set-Location 'C:\path\to\PlacerMarket\backend'
$secureUrl = Read-Host -Prompt 'Paste the Neon migrator connection URL' -AsSecureString
$urlPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureUrl)
try {
  $env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($urlPointer)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($urlPointer)
}
$env:DATABASE_SSL = 'verify-full'
npm run db:seed:catalog
```

Confirm the output reports created/already-present row counts without displaying a connection URL. Close the PowerShell window after the command completes; do not save these values in `.env`.
