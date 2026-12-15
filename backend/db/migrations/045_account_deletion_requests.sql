-- Up Migration
-- FR-88: account deletion is reviewed and anonymized; transaction rows remain.
ALTER TABLE users
  ADD COLUMN deleted_at TIMESTAMPTZ,
  ADD COLUMN anonymized_at TIMESTAMPTZ;

CREATE INDEX users_deleted_at_idx ON users (deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE account_deletion_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reason TEXT CHECK (reason IS NULL OR char_length(reason) <= 500),
  review_note TEXT,
  reviewed_by UUID REFERENCES users(id),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  CHECK ((status = 'approved' OR status = 'rejected') = (reviewed_at IS NOT NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
  CHECK ((status IN ('approved', 'rejected')) = (reviewed_by IS NOT NULL))
);

CREATE UNIQUE INDEX account_deletion_requests_one_pending_per_user_idx
  ON account_deletion_requests (user_id)
  WHERE status = 'pending';
CREATE INDEX account_deletion_requests_status_requested_idx
  ON account_deletion_requests (status, requested_at, id);

CREATE SEQUENCE account_deletion_phone_placeholder_seq;

ALTER TABLE reservations
  ALTER COLUMN city_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION prevent_reservation_snapshot_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF ROW(
       NEW.listing_id,
       NEW.buyer_id,
       NEW.seller_id,
       NEW.item_price_snapshot,
       NEW.delivery_fee_snapshot,
       NEW.total_amount_snapshot,
       NEW.currency
     ) IS DISTINCT FROM ROW(
       OLD.listing_id,
       OLD.buyer_id,
       OLD.seller_id,
       OLD.item_price_snapshot,
       OLD.delivery_fee_snapshot,
       OLD.total_amount_snapshot,
       OLD.currency
     ) THEN
    RAISE EXCEPTION 'Reservation snapshots are immutable'
      USING ERRCODE = '23514';
  END IF;

  IF ROW(
       NEW.recipient_name,
       NEW.recipient_phone,
       NEW.city_id,
       NEW.address_line1,
       NEW.address_line2,
       NEW.postal_code
     ) IS DISTINCT FROM ROW(
       OLD.recipient_name,
       OLD.recipient_phone,
       OLD.city_id,
       OLD.address_line1,
       OLD.address_line2,
       OLD.postal_code
     ) AND NOT (
       NEW.recipient_name = 'Deleted user'
       AND NEW.recipient_phone LIKE 'deleted-%'
       AND NEW.city_id IS NULL
       AND NEW.address_line1 = 'Address removed'
       AND NEW.address_line2 IS NULL
       AND NEW.postal_code IS NULL
       AND EXISTS (
         SELECT 1 FROM users
         WHERE id = OLD.buyer_id AND anonymized_at IS NOT NULL
       )
     ) THEN
    RAISE EXCEPTION 'Reservation snapshots are immutable'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL PRIVILEGES ON TABLE account_deletion_requests FROM PUBLIC;
REVOKE ALL PRIVILEGES ON SEQUENCE account_deletion_phone_placeholder_seq FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'worker') THEN
    EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE account_deletion_requests FROM worker';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'web') THEN
    EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE account_deletion_requests FROM web';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE account_deletion_requests TO web';
    EXECUTE 'REVOKE ALL PRIVILEGES ON SEQUENCE account_deletion_phone_placeholder_seq FROM web';
    EXECUTE 'GRANT USAGE ON SEQUENCE account_deletion_phone_placeholder_seq TO web';
  END IF;
END
$$;

-- Down Migration
CREATE OR REPLACE FUNCTION prevent_reservation_snapshot_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF ROW(
       NEW.listing_id,
       NEW.buyer_id,
       NEW.seller_id,
       NEW.item_price_snapshot,
       NEW.delivery_fee_snapshot,
       NEW.total_amount_snapshot,
       NEW.currency,
       NEW.recipient_name,
       NEW.recipient_phone,
       NEW.city_id,
       NEW.address_line1,
       NEW.address_line2,
       NEW.postal_code
     ) IS DISTINCT FROM ROW(
       OLD.listing_id,
       OLD.buyer_id,
       OLD.seller_id,
       OLD.item_price_snapshot,
       OLD.delivery_fee_snapshot,
       OLD.total_amount_snapshot,
       OLD.currency,
       OLD.recipient_name,
       OLD.recipient_phone,
       OLD.city_id,
       OLD.address_line1,
       OLD.address_line2,
       OLD.postal_code
     ) THEN
    RAISE EXCEPTION 'Reservation snapshots are immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TABLE IF EXISTS account_deletion_requests;
DROP SEQUENCE IF EXISTS account_deletion_phone_placeholder_seq;
DROP INDEX IF EXISTS users_deleted_at_idx;
ALTER TABLE users DROP COLUMN IF EXISTS anonymized_at, DROP COLUMN IF EXISTS deleted_at;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM reservations WHERE city_id IS NULL) THEN
    ALTER TABLE reservations ALTER COLUMN city_id SET NOT NULL;
  END IF;
END
$$;
