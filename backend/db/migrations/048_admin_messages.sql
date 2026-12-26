-- Up Migration
ALTER TABLE users
  ADD COLUMN marketing_opt_in BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE step_up_grants
  DROP CONSTRAINT step_up_grants_action_check,
  ADD CONSTRAINT step_up_grants_action_check
    CHECK (action IN (
      'payout.update', 'password.change', 'security.change', 'payout.force_release',
      'refund.request', 'refund.decide', 'payout.record', 'payout.approve',
      'payout.export', 'commission.update', 'payout.reveal', 'identity.verify',
      'message.broadcast'
    ));

CREATE TABLE admin_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  audience TEXT NOT NULL CHECK (audience IN ('all_sellers', 'all_buyers', 'all_users')),
  category TEXT NOT NULL CHECK (category IN ('service', 'promotion')),
  subject VARCHAR(120) NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  recipient_count INTEGER NOT NULL DEFAULT 0 CHECK (recipient_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX admin_announcements_created_idx
  ON admin_announcements (created_at DESC, id DESC);

CREATE TABLE admin_announcement_recipients (
  announcement_id UUID NOT NULL REFERENCES admin_announcements(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (announcement_id, user_id)
);

CREATE INDEX admin_announcement_recipients_user_created_idx
  ON admin_announcement_recipients (user_id, created_at DESC, announcement_id DESC);

CREATE TABLE admin_message_threads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  admin_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  category TEXT NOT NULL CHECK (category IN ('service', 'promotion')),
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  support_announcement_id UUID REFERENCES admin_announcements(id) ON DELETE SET NULL,
  subject VARCHAR(120) NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 120),
  archived_at TIMESTAMPTZ,
  archived_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX admin_message_support_thread_unique_idx
  ON admin_message_threads (support_announcement_id, user_id)
  WHERE support_announcement_id IS NOT NULL;

CREATE INDEX admin_message_threads_user_activity_idx
  ON admin_message_threads (user_id, updated_at DESC, id DESC);

CREATE INDEX admin_message_threads_admin_activity_idx
  ON admin_message_threads (admin_id, updated_at DESC, id DESC);

CREATE TABLE admin_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id UUID NOT NULL REFERENCES admin_message_threads(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX admin_messages_thread_created_idx
  ON admin_messages (thread_id, created_at DESC, id DESC);

CREATE TABLE admin_message_email_throttles (
  thread_id UUID PRIMARY KEY REFERENCES admin_message_threads(id) ON DELETE CASCADE,
  last_queued_at TIMESTAMPTZ NOT NULL,
  last_message_id UUID NOT NULL REFERENCES admin_messages(id) ON DELETE CASCADE
);

-- Down Migration
DROP TABLE IF EXISTS admin_message_email_throttles;
DROP TABLE IF EXISTS admin_messages;
DROP INDEX IF EXISTS admin_message_threads_admin_activity_idx;
DROP INDEX IF EXISTS admin_message_threads_user_activity_idx;
DROP INDEX IF EXISTS admin_message_support_thread_unique_idx;
DROP TABLE IF EXISTS admin_message_threads;
DROP INDEX IF EXISTS admin_announcement_recipients_user_created_idx;
DROP TABLE IF EXISTS admin_announcement_recipients;
DROP INDEX IF EXISTS admin_announcements_created_idx;
DROP TABLE IF EXISTS admin_announcements;

ALTER TABLE step_up_grants
  DROP CONSTRAINT step_up_grants_action_check,
  ADD CONSTRAINT step_up_grants_action_check
    CHECK (action IN (
      'payout.update', 'password.change', 'security.change', 'payout.force_release',
      'refund.request', 'refund.decide', 'payout.record', 'payout.approve',
      'payout.export', 'commission.update', 'payout.reveal', 'identity.verify'
    ));

ALTER TABLE users
  DROP COLUMN marketing_opt_in;
