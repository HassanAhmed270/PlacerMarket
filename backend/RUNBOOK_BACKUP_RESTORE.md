# Backup and restore owner checklist

## Purpose

Plan and verify database recovery. The application code does not take backups.

## Who

- The owner provisions backup, point-in-time recovery, retention, and restore infrastructure.
- The owner or a named recovery operator runs restore tests and drills.
- Application operators provide schema and consistency verification only.

## Owner checklist

1. **Owner:** choose a managed PostgreSQL plan with automated failover and point-in-time recovery that meets the current recovery objectives. Provider name: **owner fills**. PITR retention: **owner fills**. Recovery contact: **owner fills**.
2. **Owner:** configure immutable off-site backup copies, retention periods, access controls, and key custody. Backup provider/location: **owner fills**. Retention period: **owner fills**. Backup contact: **owner fills**.
3. **Owner:** perform a weekly restore into an isolated scratch database. Never restore over production for a routine test. Record the restore point, duration, result, and operator in the owner's recovery log.
4. **Owner:** run and document a quarterly recovery drill covering failover, point-in-time restore, application reconnection, and rollback to the recovered service. Drill participants and contact method: **owner fills**.
5. **Recovery operator:** after restoring the scratch database, run `npm run db:check-schema` from `backend/` and investigate any schema mismatch before application use.
6. **Recovery operator:** compare row counts and expected integrity checks for `ledger_entries`, `money_audit_events`, `refunds`, and `consistency_findings` against the backup point and the recovery record. Do not invent counts or repair accounting rows manually.
7. **Recovery operator:** inspect settlement consistency job output and queue state, including pending, active, retrying, and dead-letter work. Determine whether any job needs a safe, documented retry; do not enqueue duplicates by hand.
8. **Owner:** document Redis recovery separately. Redis loss affects readiness and shared request-rate-limit state; do not assume application-local counters replace it. Record provider recovery behavior and operator contact: **owner fills**.

## Verify

- The owner has recorded the provider, recovery objectives, retention, contacts, and completed drill evidence.
- The scratch restore passes the schema check and the recorded ledger, consistency, and queue checks.
- Application code has not been represented as a backup system.

## Sources

- `backend/Phases.md` — FR-79 and FR-79a recovery requirements.
- `backend/PHASE6_LAUNCH_READINESS_REPORT.md` — owner/infrastructure recovery actions.
- `backend/src/routes/health.routes.js` — readiness dependencies on PostgreSQL and Redis.
- `backend/src/modules/settlementConsistency.service.js` — consistency findings and report behavior.
- `backend/src/lib/queue.js` — durable queue and health operations.
- `backend/db/migrations/020_phase4_expand.sql` — `ledger_entries` and `money_audit_events`.
- `backend/db/migrations/042_settlement_consistency_findings.sql` — `consistency_findings`.
- `backend/RUNBOOK_DATABASE_ROLES.md` — application and operator database-role boundaries.
