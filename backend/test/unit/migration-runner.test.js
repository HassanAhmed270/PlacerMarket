const fs = require('fs');
const path = require('path');
const { parseInitialSchema } = require('../../db/migrate');
const {
  migrationFiles, upSection, generateSnapshot, normalizeLineEndings,
} = require('../../db/generate-schema-snapshot');

describe('FR-79b migration support', () => {
  test('schema compatibility parser identifies tables, columns, and enum labels without treating constraints as columns', () => {
    const parsed = parseInitialSchema(`
      CREATE TYPE sample_status AS ENUM ('draft', 'published');
      CREATE TABLE sample (
        id UUID PRIMARY KEY,
        title TEXT NOT NULL,
        CONSTRAINT title_unique UNIQUE (title),
        CHECK (length(title) > 0)
      );
    `);
    expect(parsed.tables.get('sample')).toEqual(['id', 'title']);
    expect(parsed.enums.get('sample_status')).toEqual(['draft', 'published']);
  });

  test('snapshot generator orders numbered SQL migrations and includes only each up section', () => {
    expect(migrationFiles()).toEqual([
      '001_initial_schema.sql', '002_pgboss_schema.sql', '003_auth_foundation.sql',
      '004_email_code_purpose.sql',
      '005_staff_totp_replay_guard.sql',
        '006_measurement_field_lifecycle.sql', '007_payout_encryption_envelope.sql',
        '008_manual_identity_verification.sql',
        '009_seller_authenticator_step_up.sql',
        '010_payout_controls.sql',
        '011_listing_media.sql',
        '012_listing_revisions.sql',
        '013_messaging_rules.sql', '014_conversation_access_notifications.sql',
        '015_managed_listing_attributes.sql', '016_listing_search.sql',
        '017_listing_slugs_seo.sql',
        '019_public_page_snapshots.sql',
        '020_phase4_expand.sql',
        '021_listing_search_availability.sql',
        '022_order_exceptions.sql',
        '023_order_exception_resolution.sql',
        '024_dispute_refund_exception.sql',
        '025_manual_two_admin_refunds.sql',
        '026_admin_manual_refund_read_idx.sql',
        '027_refund_failure_tracking.sql',
        '028_commission_snapshot.sql',
        '029_seller_payouts.sql',
        '030_payout_approval.sql',
        '031_seller_held_funds.sql',
        '032_partial_refunds.sql',
        '033_dispute_outcomes.sql',
        '034_delivery_outcomes.sql',
        '035_lost_delivery_refunds.sql',
        '036_return_requests.sql',
        '037_chargebacks.sql',
        '038_dispute_evidence_withdrawal.sql',
        '039_dispute_sla_reminders.sql',
        '040_two_way_reviews.sql',
        '041_immutable_review_audit_references.sql',
        '042_settlement_consistency_findings.sql',
        '043_commission_step_up_action.sql',
        '044_catalog_sizes_city_selection.sql',
        '045_account_deletion_requests.sql',
        '046_payout_proof_and_reveal.sql',
        '047_identity_verify_step_up.sql',
        '048_admin_messages.sql',
    ]);
    expect(upSection('-- Up Migration\nCREATE TABLE x (id int);\n-- Down Migration\nDROP TABLE x;', 'sample.sql'))
      .toBe('CREATE TABLE x (id int);');
    expect(normalizeLineEndings(generateSnapshot())).toBe(
      normalizeLineEndings(fs.readFileSync(path.join(__dirname, '..', '..', 'schema.sql'), 'utf8'))
    );
    // FR-79b: a CRLF checkout of the same SQL still produces the same up section.
    expect(upSection('-- Up Migration\r\nCREATE TABLE x (id int);\r\n-- Down Migration\r\nDROP TABLE x;', 'crlf.sql'))
      .toBe('CREATE TABLE x (id int);');
  });

  test('FR-69, SEC-39: manual-refund migration adds terminal decisions and refund step-up actions', () => {
    const migration = fs.readFileSync(
      path.join(__dirname, '..', '..', 'db', 'migrations', '025_manual_two_admin_refunds.sql'),
      'utf8'
    );
    expect(migration).toContain("'rejected', 'expired'");
    expect(migration).toContain("'refund.request', 'refund.decide'");
    expect(migration).toContain('refunds_manual_approval_identity');
    expect(migration).toContain('decided_at TIMESTAMPTZ');
    expect(generateSnapshot()).toContain('-- Migration: 025_manual_two_admin_refunds.sql');
  });

  test('FR-28: Admin messages use separate tables and add promotion opt-in and broadcast step-up', () => {
    const migration = fs.readFileSync(
      path.join(__dirname, '..', '..', 'db', 'migrations', '048_admin_messages.sql'),
      'utf8'
    );
    expect(migration).toContain('marketing_opt_in BOOLEAN NOT NULL DEFAULT false');
    expect(migration).toContain("'message.broadcast'");
    expect(migration).toContain('CREATE TABLE admin_announcements');
    expect(migration).toContain('CREATE TABLE admin_announcement_recipients');
    expect(migration).toContain('CREATE TABLE admin_message_threads');
    expect(migration).toContain('CREATE TABLE admin_messages');
    expect(migration).toContain('CREATE TABLE admin_message_email_throttles');
    expect(migration).not.toMatch(/ALTER TABLE (conversations|messages)\b/i);
    expect(generateSnapshot()).toContain('-- Migration: 048_admin_messages.sql');
  });

  test('FR-69: manual refund queue has an index for descending request-time keyset pagination', () => {
    const migration = fs.readFileSync(
      path.join(__dirname, '..', '..', 'db', 'migrations', '026_admin_manual_refund_read_idx.sql'),
      'utf8'
    );
    expect(migration).toContain('ON refunds (requested_at DESC, id DESC)');
    expect(migration).toContain("WHERE trigger = 'manual_admin'");
    expect(generateSnapshot()).toContain('-- Migration: 026_admin_manual_refund_read_idx.sql');
  });

  test('FR-69: failed refund retries track attempts and attention state', () => {
    const migration = fs.readFileSync(
      path.join(__dirname, '..', '..', 'db', 'migrations', '027_refund_failure_tracking.sql'),
      'utf8'
    );
    expect(migration).toContain('attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0)');
    expect(migration).toContain('last_error_code TEXT');
    expect(migration).toContain('last_attempt_at TIMESTAMPTZ');
    expect(migration).toContain('needs_attention_at TIMESTAMPTZ');
    expect(migration).toContain("CREATE INDEX refunds_failed_needs_attention_idx");
    expect(migration).toContain("WHERE status = 'failed' AND needs_attention_at IS NOT NULL");
    expect(generateSnapshot()).toContain('-- Migration: 027_refund_failure_tracking.sql');
  });
});
