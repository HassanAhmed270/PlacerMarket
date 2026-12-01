# Incident response owner checklist

## Purpose

Coordinate a production incident without exposing credentials, personal data, or payment details.

## Who

- The owner is incident commander until another named person accepts that role.
- An authorized operator checks service health and applies an approved payment pause.
- The owner coordinates provider, legal, user, and status communications.

## Severity

| Severity | Working definition | Initial response |
|---|---|---|
| SEV-1 | Suspected payment/data integrity issue, active credential compromise, or all instances unable to serve requests | Owner leads immediately; pause affected payment processing when appropriate; preserve logs and audit evidence |
| SEV-2 | A major user flow or a dependency is degraded, but core data integrity is not known to be at risk | Owner assigns an operator and tracks recovery and user impact |
| SEV-3 | Limited defect with a safe workaround and no known integrity or security impact | Record, assign, and schedule a controlled fix |

## Owner checklist

1. **First 0–5 minutes — owner:** declare the incident, choose a severity, appoint an incident commander and note the start time in the incident record. Do not paste secrets, tokens, grants, payment details, or personal data into the record.
2. **First 0–5 minutes — operator:** check `/healthz` and `/readyz` on the affected service. `/healthz` only reports process health; `/readyz` also checks PostgreSQL and Redis. Record status codes, timestamps, and request IDs, not connection details.
3. **First 5–10 minutes — owner:** for a payment-integrity or provider incident, decide whether to pause new payment operations. If authorized, set `PAYMENTS_ENABLED` to disabled in the hosting secret/configuration control plane and restart the affected web process; do not change provider state or credentials from the application shell.
4. **First 5–10 minutes — operator:** an authorized Admin with `operations.view` checks **Admin metrics** (`GET /api/admin/metrics`) and relevant structured logs. Metrics are per process and reset on restart; compare every instance rather than treating one instance as a global total.
5. **First 10–15 minutes — owner:** contact the provider or infrastructure operator using the organization's approved channel. Contact person: **owner fills**. Provider incident reference: **owner fills**. User/status update channel: **owner fills**.
6. **Owner/operator:** if credentials may be exposed, rotate only the affected secret through the approved secret manager, then verify dependent services. Secret variable names used by current production config include `JWT_ACCESS_SECRET`, `EMAIL_PROVIDER_API_KEY`, `EMAIL_QUEUE_ENCRYPTION_SECRET`, `STAFF_TOTP_ENCRYPTION_SECRET`, `PAYOUT_ENCRYPTION_KEYS_JSON`, `PAYOUT_ENCRYPTION_ACTIVE_KEY_ID`, `MEDIA_SIGNING_SECRET`, and `CHALLENGE_PROVIDER_KEY`. Also protect database and Redis credentials held in `DATABASE_URL` and `REDIS_URL`. Never include a value in the incident log.
7. **Owner:** communicate with placeholders until the audience and facts are confirmed: **Audience:** owner fills; **Incident status:** owner fills; **Next update time (PKT):** owner fills. Do not state that payments or data are restored until verified.
8. **Owner/operator:** after recovery, capture the timeline, impact, detection, actions, provider references, unresolved risks, and follow-up owner. Keep the incident record access-controlled.

## Verify

- The incident has a commander, severity, timeline, affected service, and owner-approved status updates.
- Health, readiness, Admin metrics, and logs were checked without exposing secret values or personal data.
- Payment pause, credential rotation, and recovery are confirmed by the responsible operator; the post-incident review has owners and due dates.

## Post-incident record

- Incident ID: **owner fills**
- Severity and commander: **owner fills**
- Start, detection, mitigation, and recovery times (PKT): **owner fills**
- User and payment impact: **owner fills**
- Root cause and evidence references: **owner fills**
- Follow-up actions, owners, and dates (PKT): **owner fills**

## Sources

- `backend/src/routes/health.routes.js` — `/healthz` and `/readyz` behavior.
- `backend/src/routes/admin.routes.js` — **Admin metrics** endpoint and permission.
- `backend/src/lib/metrics.js` — per-process metrics and restart scope.
- `backend/src/lib/logger.js` — structured log fields and redaction.
- `backend/src/middleware/accessLog.js` — request ID, route, method, status, and duration fields.
- `backend/src/config.js` — payment gate and production secret variable names.
- `backend/src/lib/keyProvider.js` — payout encryption variable names.
- `backend/specs.md` — FR-79h deployment and recovery context.
