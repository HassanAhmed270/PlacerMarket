const crypto = require('node:crypto');
const { Pool } = require('pg');
const { runMigrations } = require('../db/migrate');
const { QUEUES, createQueueClient } = require('../src/lib/queue');
const { sslOptionFor } = require('../src/lib/databaseConnection');

const adminDatabaseUrl = process.env.ROLE_TEST_ADMIN_DATABASE_URL;
const ssl = sslOptionFor(process.env);
const quoteIdentifier = (value) => `"${String(value).replace(/"/g, '""')}"`;
const quoteLiteral = (value) => `'${String(value).replace(/'/g, "''")}'`;

function roleUrl(adminUrl, databaseName, username, password) {
  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  url.username = username;
  url.password = password;
  return url.toString();
}

function adminUrlForDatabase(adminUrl, databaseName) {
  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

async function expectPermissionDenied(run) {
  try {
    await run();
  } catch (error) {
    if (error.code === '42501') return;
    throw error;
  }
  throw new Error('Expected PostgreSQL permission error 42501.');
}

async function main() {
  if (!adminDatabaseUrl) {
    throw new Error('ROLE_TEST_ADMIN_DATABASE_URL is required; no default database URL is used.');
  }

  const suffix = crypto.randomBytes(5).toString('hex');
  const databaseName = `placer_role_test_${suffix}`;
  const roles = { web: 'web', worker: 'worker', migrator: 'migrator', readonly: 'readonly' };
  const passwords = Object.fromEntries(Object.keys(roles)
    .map((name) => [name, crypto.randomBytes(32).toString('base64url')]));
  const createdRoles = [];
  const adminPool = new Pool({ connectionString: adminDatabaseUrl, ssl, max: 1 });
  let adminDbPool;
  let migratorPool;
  let webPool;
  let workerPool;
  let readonlyPool;
  let workerClient;
  let stage = 'creating disposable database and roles';

  try {
    const existingRoleNames = (await adminPool.query(
      'SELECT rolname FROM pg_roles WHERE rolname = ANY($1)',
      [Object.values(roles)]
    )).rows.map(({ rolname }) => rolname);
    if (existingRoleNames.length) {
      throw new Error('The scratch cluster already contains one or more runbook role names.');
    }

    for (const [name, roleName] of Object.entries(roles)) {
      await adminPool.query(
        `CREATE ROLE ${quoteIdentifier(roleName)} LOGIN PASSWORD ${quoteLiteral(passwords[name])}`
      );
      createdRoles.push(roleName);
    }

    await adminPool.query(`CREATE DATABASE ${quoteIdentifier(databaseName)}`);
    await adminPool.query(
      `GRANT CONNECT, CREATE ON DATABASE ${quoteIdentifier(databaseName)} TO ${quoteIdentifier(roles.migrator)}`
    );
    await adminPool.query(
      `GRANT CONNECT ON DATABASE ${quoteIdentifier(databaseName)} TO ${quoteIdentifier(roles.web)}, ${quoteIdentifier(roles.worker)}, ${quoteIdentifier(roles.readonly)}`
    );

    adminDbPool = new Pool({
      connectionString: adminUrlForDatabase(adminDatabaseUrl, databaseName),
      ssl,
      max: 1,
    });
    await adminDbPool.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${quoteIdentifier(roles.migrator)}`);
    for (const roleName of Object.values(roles)) {
      await adminDbPool.query(`GRANT USAGE ON SCHEMA public TO ${quoteIdentifier(roleName)}`);
    }

    stage = 'running all database migrations as migrator';
    const migrationResults = await runMigrations({
      databaseUrl: roleUrl(adminDatabaseUrl, databaseName, roles.migrator, passwords.migrator),
    });
    console.log(`PASS test:roles: ${migrationResults.length} migrations ran as migrator`);

    migratorPool = new Pool({
      connectionString: roleUrl(adminDatabaseUrl, databaseName, roles.migrator, passwords.migrator),
      ssl,
      max: 2,
    });
    stage = 'granting least-privilege application access';
    for (const roleName of [roles.web, roles.worker]) {
      await migratorPool.query(
        `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${quoteIdentifier(roleName)}`
      );
      await migratorPool.query(
        `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${quoteIdentifier(roleName)}`
      );
      await migratorPool.query(
        `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO ${quoteIdentifier(roleName)}`
      );
      await migratorPool.query(
        `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO ${quoteIdentifier(roleName)}`
      );
      await migratorPool.query(
        `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO ${quoteIdentifier(roleName)}`
      );
      await migratorPool.query(`GRANT USAGE ON SCHEMA pgboss TO ${quoteIdentifier(roleName)}`);
    }
    await migratorPool.query(`REVOKE ALL PRIVILEGES ON size_options FROM ${quoteIdentifier(roles.web)}`);
    await migratorPool.query(`GRANT SELECT ON size_options TO ${quoteIdentifier(roles.web)}`);
    await migratorPool.query(`REVOKE ALL PRIVILEGES ON account_deletion_requests FROM ${quoteIdentifier(roles.web)}`);
    await migratorPool.query(`GRANT SELECT, INSERT, UPDATE ON account_deletion_requests TO ${quoteIdentifier(roles.web)}`);
    await migratorPool.query(`REVOKE ALL PRIVILEGES ON account_deletion_requests FROM ${quoteIdentifier(roles.worker)}`);
    await migratorPool.query(`REVOKE ALL PRIVILEGES ON SEQUENCE account_deletion_phone_placeholder_seq FROM ${quoteIdentifier(roles.web)}`);
    await migratorPool.query(`GRANT USAGE ON SEQUENCE account_deletion_phone_placeholder_seq TO ${quoteIdentifier(roles.web)}`);
    await migratorPool.query(
      `GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${quoteIdentifier(roles.readonly)}`
    );
    await migratorPool.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${quoteIdentifier(roles.migrator)} IN SCHEMA public
       GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quoteIdentifier(roles.web)}, ${quoteIdentifier(roles.worker)}`
    );
    await migratorPool.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${quoteIdentifier(roles.migrator)} IN SCHEMA public
       GRANT USAGE, SELECT ON SEQUENCES TO ${quoteIdentifier(roles.web)}, ${quoteIdentifier(roles.worker)}`
    );
    await migratorPool.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${quoteIdentifier(roles.migrator)} IN SCHEMA public
       GRANT SELECT ON TABLES TO ${quoteIdentifier(roles.readonly)}`
    );
    await migratorPool.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${quoteIdentifier(roles.migrator)} IN SCHEMA pgboss
       GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quoteIdentifier(roles.web)}, ${quoteIdentifier(roles.worker)}`
    );
    await migratorPool.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${quoteIdentifier(roles.migrator)} IN SCHEMA pgboss
       GRANT USAGE, SELECT ON SEQUENCES TO ${quoteIdentifier(roles.web)}, ${quoteIdentifier(roles.worker)}`
    );
    await migratorPool.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${quoteIdentifier(roles.migrator)} IN SCHEMA pgboss
       GRANT EXECUTE ON FUNCTIONS TO ${quoteIdentifier(roles.web)}, ${quoteIdentifier(roles.worker)}`
    );

    for (const table of [
      'ledger_entries',
      'money_audit_events',
      'review_moderation_events',
      'consistency_findings',
    ]) {
      await migratorPool.query(
        `REVOKE UPDATE, DELETE, TRUNCATE ON ${quoteIdentifier(table)}
         FROM ${quoteIdentifier(roles.web)}, ${quoteIdentifier(roles.worker)}`
      );
    }
    await migratorPool.query(`
      CREATE TABLE role_test_privilege_probe (
        id BIGSERIAL PRIMARY KEY,
        label text NOT NULL
      )
    `);

    webPool = new Pool({
      connectionString: roleUrl(adminDatabaseUrl, databaseName, roles.web, passwords.web),
      ssl,
      max: 1,
    });
    stage = 'proving web read and write privileges';
    const { rows: webRows } = await webPool.query(
      "INSERT INTO role_test_privilege_probe (label) VALUES ('web') RETURNING id, label"
    );
    if (webRows.length !== 1 || webRows[0].label !== 'web') throw new Error('Web read/write probe did not round-trip.');
    console.log('PASS test:roles: web inserted and read a row');

    stage = 'proving web has SELECT-only access to size options';
    const { rows: sizeOptions } = await webPool.query('SELECT id FROM size_options LIMIT 1');
    if (!sizeOptions.length) throw new Error('Web could not read seeded size options.');
    await expectPermissionDenied(() => webPool.query(
      "INSERT INTO size_options (size_system, label, display_order) VALUES ('alpha', 'role-test', 99)"
    ));
    await expectPermissionDenied(() => webPool.query('UPDATE size_options SET is_active = is_active WHERE false'));
    await expectPermissionDenied(() => webPool.query('DELETE FROM size_options WHERE false'));
    await expectPermissionDenied(() => webPool.query('TRUNCATE size_options'));
    console.log('PASS test:roles: web can SELECT size_options and cannot INSERT, UPDATE, DELETE, or TRUNCATE');

    stage = 'proving web cannot delete account-deletion audit rows';
    const { rows: auditUsers } = await migratorPool.query(
      `INSERT INTO users (full_name, phone, password_hash)
       VALUES ('Role test user', $1::varchar, 'role-test-password')
       RETURNING id`,
      [`role-${Date.now().toString().slice(-12)}`]
    );
    const { rows: deletionRequests } = await webPool.query(
      `INSERT INTO account_deletion_requests (user_id, status)
       VALUES ($1::uuid, 'pending') RETURNING id`,
      [auditUsers[0].id]
    );
    await webPool.query(
      'UPDATE account_deletion_requests SET reason = $1::text WHERE id = $2::uuid',
      ['role test', deletionRequests[0].id]
    );
    await webPool.query(
      'SELECT nextval($1::regclass)',
      ['account_deletion_phone_placeholder_seq']
    );
    await expectPermissionDenied(() => webPool.query(
      'DELETE FROM account_deletion_requests WHERE id = $1::uuid',
      [deletionRequests[0].id]
    ));
    await expectPermissionDenied(() => webPool.query('TRUNCATE account_deletion_requests'));
    console.log('PASS test:roles: web can read and update deletion requests but cannot DELETE or TRUNCATE');

    stage = 'proving web cannot update ledger entries';
    await expectPermissionDenied(() => webPool.query('UPDATE ledger_entries SET amount = amount WHERE false'));
    console.log('PASS test:roles: web cannot UPDATE ledger_entries');

    workerPool = new Pool({
      connectionString: roleUrl(adminDatabaseUrl, databaseName, roles.worker, passwords.worker),
      ssl,
      max: 1,
    });
    stage = 'proving worker append-only restrictions';
    await expectPermissionDenied(() => workerPool.query('DELETE FROM ledger_entries WHERE false'));
    console.log('PASS test:roles: worker cannot DELETE ledger_entries');

    readonlyPool = new Pool({
      connectionString: roleUrl(adminDatabaseUrl, databaseName, roles.readonly, passwords.readonly),
      ssl,
      max: 1,
    });
    stage = 'proving readonly SELECT and INSERT restrictions';
    const { rows: readonlyRows } = await readonlyPool.query('SELECT id, label FROM role_test_privilege_probe');
    if (readonlyRows.length !== 1 || readonlyRows[0].label !== 'web') {
      throw new Error('Readonly could not read the privilege probe.');
    }
    await expectPermissionDenied(() => readonlyPool.query(
      "INSERT INTO role_test_privilege_probe (label) VALUES ('readonly')"
    ));
    console.log('PASS test:roles: readonly can SELECT and cannot INSERT');

    stage = 'proving append-only revokes';
    for (const table of [
      'ledger_entries',
      'money_audit_events',
      'review_moderation_events',
      'consistency_findings',
    ]) {
      const { rows: privileges } = await migratorPool.query(
        `SELECT
           has_table_privilege($1, $3, 'UPDATE') OR has_table_privilege($1, $3, 'DELETE') OR has_table_privilege($1, $3, 'TRUNCATE')
             AS web_can_mutate,
           has_table_privilege($2, $3, 'UPDATE') OR has_table_privilege($2, $3, 'DELETE') OR has_table_privilege($2, $3, 'TRUNCATE')
             AS worker_can_mutate`,
        [roles.web, roles.worker, table]
      );
      if (privileges[0].web_can_mutate || privileges[0].worker_can_mutate) {
        throw new Error(`Append-only privileges were not revoked for ${table}.`);
      }
    }
    console.log('PASS test:roles: append-only UPDATE, DELETE, and TRUNCATE are revoked');

    stage = 'proving worker pg-boss send and fetch';
    workerClient = createQueueClient({
      connectionString: roleUrl(adminDatabaseUrl, databaseName, roles.worker, passwords.worker),
      worker: true,
    });
    await workerClient.start();
    const jobData = { roleTest: suffix };
    let timeout;
    const received = new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('Worker did not fetch its queue probe job.')), 10000);
      workerClient.boss.work(
        QUEUES.NOTIFICATIONS,
        { localConcurrency: 1, batchSize: 1, pollingIntervalSeconds: 0.5, notifyPollingIntervalSeconds: 0.5 },
        async (jobs) => resolve(jobs[0]?.data)
      ).catch(reject);
    });
    const receivedResult = received.then((fetched) => ({ fetched }), (error) => ({ error }));
    let fetched;
    try {
      await workerClient.enqueue(QUEUES.NOTIFICATIONS, jobData, {
        idempotencyKey: `role-test:${suffix}`,
        orderingKey: `role-test:${suffix}`,
      });
      const result = await receivedResult;
      if (result.error) throw result.error;
      fetched = result.fetched;
    } finally {
      clearTimeout(timeout);
    }
    if (fetched?.roleTest !== suffix) throw new Error('Worker fetched a different queue probe payload.');
    console.log('PASS test:roles: worker sent and fetched a pg-boss job');
  } catch (error) {
    console.error(`FAIL test:roles: ${stage} (${error.code || 'unexpected error'})`);
    process.exitCode = 1;
  } finally {
    if (workerClient) {
      try { await workerClient.stop(); } catch { process.exitCode = 1; }
    }
    for (const pool of [readonlyPool, workerPool, webPool, migratorPool, adminDbPool]) {
      if (pool) await pool.end().catch(() => { process.exitCode = 1; });
    }
    if (databaseName) {
      try {
        await adminPool.query(
          'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
          [databaseName]
        );
        await adminPool.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(databaseName)}`);
      } catch {
        console.error('FAIL test:roles: disposable database cleanup (cleanup error)');
        process.exitCode = 1;
      }
    }
    for (const roleName of createdRoles.reverse()) {
      try {
        await adminPool.query(`DROP ROLE IF EXISTS ${quoteIdentifier(roleName)}`);
      } catch {
        console.error('FAIL test:roles: temporary role cleanup (cleanup error)');
        process.exitCode = 1;
      }
    }
    await adminPool.end();
  }
}

main().catch(() => {
  console.error('FAIL test:roles: setup (unexpected error)');
  process.exitCode = 1;
});
