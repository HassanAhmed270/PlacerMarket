-- Up Migration
ALTER TABLE step_up_grants
  DROP CONSTRAINT step_up_grants_action_check,
  ADD CONSTRAINT step_up_grants_action_check
    CHECK (action IN (
      'payout.update', 'password.change', 'security.change', 'payout.force_release',
      'refund.request', 'refund.decide', 'payout.record', 'payout.approve',
      'payout.export', 'commission.update', 'payout.reveal'
    ));

ALTER TABLE seller_payouts
  ADD COLUMN proof_key TEXT,
  ADD COLUMN proof_content_type TEXT,
  ADD COLUMN proof_uploaded_by UUID REFERENCES users(id),
  ADD COLUMN proof_uploaded_at TIMESTAMPTZ,
  ADD CONSTRAINT seller_payouts_proof_fields_check CHECK (
    (proof_key IS NULL AND proof_content_type IS NULL AND proof_uploaded_by IS NULL AND proof_uploaded_at IS NULL)
    OR
    (proof_key IS NOT NULL AND proof_content_type = 'image/webp'
      AND proof_uploaded_by IS NOT NULL AND proof_uploaded_at IS NOT NULL AND status = 'paid')
  );

CREATE FUNCTION prevent_seller_payout_proof_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.proof_key IS NOT NULL THEN
      RAISE EXCEPTION 'Seller payout proof is immutable';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.proof_key IS NOT NULL AND (
    NEW.proof_key IS DISTINCT FROM OLD.proof_key OR
    NEW.proof_content_type IS DISTINCT FROM OLD.proof_content_type OR
    NEW.proof_uploaded_by IS DISTINCT FROM OLD.proof_uploaded_by OR
    NEW.proof_uploaded_at IS DISTINCT FROM OLD.proof_uploaded_at
  ) THEN
    RAISE EXCEPTION 'Seller payout proof is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER seller_payout_proof_immutable
  BEFORE UPDATE OF proof_key, proof_content_type, proof_uploaded_by, proof_uploaded_at
  ON seller_payouts
  FOR EACH ROW
  EXECUTE FUNCTION prevent_seller_payout_proof_mutation();

CREATE TRIGGER seller_payout_proof_no_delete
  BEFORE DELETE ON seller_payouts
  FOR EACH ROW
  EXECUTE FUNCTION prevent_seller_payout_proof_mutation();

-- Down Migration
DROP TRIGGER seller_payout_proof_no_delete ON seller_payouts;
DROP TRIGGER seller_payout_proof_immutable ON seller_payouts;
DROP FUNCTION prevent_seller_payout_proof_mutation();

ALTER TABLE seller_payouts
  DROP CONSTRAINT seller_payouts_proof_fields_check,
  DROP COLUMN proof_uploaded_at,
  DROP COLUMN proof_uploaded_by,
  DROP COLUMN proof_content_type,
  DROP COLUMN proof_key;

ALTER TABLE step_up_grants
  DROP CONSTRAINT step_up_grants_action_check,
  ADD CONSTRAINT step_up_grants_action_check
    CHECK (action IN (
      'payout.update', 'password.change', 'security.change', 'payout.force_release',
      'refund.request', 'refund.decide', 'payout.record', 'payout.approve',
      'payout.export', 'commission.update'
    ));
