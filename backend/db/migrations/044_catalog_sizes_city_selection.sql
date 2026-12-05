-- Up Migration
ALTER TABLE sub_categories
  ADD COLUMN size_system TEXT NOT NULL DEFAULT 'alpha'
    CHECK (size_system IN ('alpha', 'kids', 'none'));

CREATE TABLE size_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  size_system TEXT NOT NULL CHECK (size_system IN ('alpha', 'kids')),
  label VARCHAR(30) NOT NULL,
  display_order INTEGER NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (size_system, label)
);

INSERT INTO size_options (size_system, label, display_order) VALUES
  ('alpha', 'XS', 1),
  ('alpha', 'S', 2),
  ('alpha', 'M', 3),
  ('alpha', 'L', 4),
  ('alpha', 'XL', 5),
  ('alpha', 'XXL', 6),
  ('alpha', 'Free Size', 7),
  ('kids', '0-3 months', 1),
  ('kids', '3-6 months', 2),
  ('kids', '6-12 months', 3),
  ('kids', '1-2 years', 4),
  ('kids', '2-3 years', 5),
  ('kids', '3-4 years', 6),
  ('kids', '4-5 years', 7),
  ('kids', '5-6 years', 8),
  ('kids', '6-7 years', 9),
  ('kids', '7-8 years', 10),
  ('kids', '8-9 years', 11),
  ('kids', '9-10 years', 12),
  ('kids', '10-11 years', 13),
  ('kids', '11-12 years', 14),
  ('kids', '12-13 years', 15),
  ('kids', '13-14 years', 16),
  ('kids', '16', 17),
  ('kids', '18', 18),
  ('kids', '20', 19),
  ('kids', '22', 20),
  ('kids', '24', 21),
  ('kids', '26', 22),
  ('kids', '28', 23),
  ('kids', '30', 24),
  ('kids', '32', 25),
  ('kids', '34', 26)
ON CONFLICT (size_system, label) DO NOTHING;

ALTER TABLE listings
  ADD COLUMN size_option_id UUID REFERENCES size_options(id);

ALTER TABLE listing_revisions
  ADD COLUMN proposed_size_option_id UUID REFERENCES size_options(id);

ALTER TABLE listing_search
  ADD COLUMN size_option_id UUID REFERENCES size_options(id);

CREATE INDEX listings_size_option_id_idx
  ON listings (size_option_id) WHERE size_option_id IS NOT NULL;
CREATE INDEX listing_search_size_option_id_idx
  ON listing_search (size_option_id, published_at DESC, listing_id)
  WHERE size_option_id IS NOT NULL;

ALTER TABLE users
  ADD COLUMN city_changed_at TIMESTAMPTZ;

REVOKE ALL PRIVILEGES ON TABLE size_options FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'web') THEN
    EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE size_options FROM web';
    EXECUTE 'GRANT SELECT ON TABLE size_options TO web';
  END IF;
END
$$;

-- Down Migration
DROP INDEX IF EXISTS listing_search_size_option_id_idx;
DROP INDEX IF EXISTS listings_size_option_id_idx;
ALTER TABLE listing_search DROP COLUMN IF EXISTS size_option_id;
ALTER TABLE listing_revisions DROP COLUMN IF EXISTS proposed_size_option_id;
ALTER TABLE listings DROP COLUMN IF EXISTS size_option_id;
DROP TABLE IF EXISTS size_options;
ALTER TABLE sub_categories DROP COLUMN IF EXISTS size_system;
ALTER TABLE users DROP COLUMN IF EXISTS city_changed_at;
