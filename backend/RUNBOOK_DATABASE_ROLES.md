# Database roles runbook

The owner creates the database roles listed below. Poshaak does not provision or grant database roles itself. `npm run test:roles` requires a disposable, isolated PostgreSQL cluster where these role names do not already exist; it refuses to replace existing roles and removes only roles and a database it created.

Replace `<database-name>` with the actual database identifier. Set role passwords using placeholders, then store the resulting connection strings in the host's secret manager. Do not put real passwords in this runbook.

Run role creation and database/schema grants as the database owner:
```sql
CREATE ROLE web LOGIN PASSWORD '<web-password>';
CREATE ROLE worker LOGIN PASSWORD '<worker-password>';
CREATE ROLE migrator LOGIN PASSWORD '<migrator-password>';
CREATE ROLE readonly LOGIN PASSWORD '<readonly-password>';

GRANT CONNECT ON DATABASE <database-name> TO web, worker, migrator, readonly;
GRANT CREATE ON DATABASE <database-name> TO migrator;
GRANT USAGE ON SCHEMA public TO web, worker, readonly;
GRANT USAGE, CREATE ON SCHEMA public TO migrator;
```

Apply migrations using the `migrator` connection. Migration 002 creates the `pgboss` schema owned by `migrator`. Then run the following grants, default privileges, and append-only revokes while connected as `migrator`, which owns the migrated tables, sequences, and functions:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO web, worker;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO web, worker;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO readonly;

-- Catalog size options are read-only to the web role.
REVOKE ALL PRIVILEGES ON size_options FROM web;
GRANT SELECT ON size_options TO web;

-- Account deletion requests are retained as an audit trail; web cannot delete them.
REVOKE ALL PRIVILEGES ON account_deletion_requests FROM web;
GRANT SELECT, INSERT, UPDATE ON account_deletion_requests TO web;
REVOKE ALL PRIVILEGES ON account_deletion_requests FROM worker;
REVOKE ALL PRIVILEGES ON SEQUENCE account_deletion_phone_placeholder_seq FROM web;
GRANT USAGE ON SEQUENCE account_deletion_phone_placeholder_seq TO web;

-- Web publishes jobs and worker publishes/fetches through pg-boss.
GRANT USAGE ON SCHEMA pgboss TO web, worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO web, worker;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO web, worker;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO web, worker;

-- Apply to objects created later by the migrator role.
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO web, worker;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO web, worker;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA public
  GRANT SELECT ON TABLES TO readonly;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA pgboss
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO web, worker;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA pgboss
  GRANT USAGE, SELECT ON SEQUENCES TO web, worker;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA pgboss
  GRANT EXECUTE ON FUNCTIONS TO web, worker;

REVOKE UPDATE, DELETE, TRUNCATE ON ledger_entries FROM web, worker;
REVOKE UPDATE, DELETE, TRUNCATE ON money_audit_events FROM web, worker;
REVOKE UPDATE, DELETE, TRUNCATE ON review_moderation_events FROM web, worker;
REVOKE UPDATE, DELETE, TRUNCATE ON consistency_findings FROM web, worker;
```

The `FOR ROLE migrator` clauses make these defaults apply to later objects created by the migrator. On Neon, use the **direct** endpoint for `DATABASE_URL_MIGRATOR` (migration DDL) and `QUEUE_DATABASE_URL` / `DATABASE_URL_WORKER` (pg-boss uses a persistent session for `LISTEN/NOTIFY`). The web `DATABASE_URL` may use the pooled endpoint. Configure `DATABASE_URL_WORKER` and `DATABASE_URL_MIGRATOR`; either may be omitted to fall back to `DATABASE_URL`. The queue keeps `QUEUE_DATABASE_URL` highest precedence, then `DATABASE_URL_WORKER`, then `DATABASE_URL`.

`webhook_inbox` is not included because the worker legitimately updates delivery status, attempts, and payment references. `refunds` is also not append-only: application code legitimately changes refund state. Migrator owns DDL and should not be used by web or worker processes.

## Verify

Run these read-only checks with the role-creating operator:

```sql
SELECT has_table_privilege('web', 'ledger_entries', 'UPDATE') AS web_can_update;
SELECT has_table_privilege('worker', 'money_audit_events', 'DELETE') AS worker_can_delete;
SELECT has_table_privilege('worker', 'webhook_inbox', 'UPDATE') AS worker_can_update_webhook;
```

Expected: the first two results are `false`; the webhook result is `true` because the worker owns inbox processing updates.
