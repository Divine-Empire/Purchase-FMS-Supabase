-- Vendor Master refactor: uuid PK, snake_case columns, DB-generated vendor_code (V<n>,
-- current_max+1 via a sequence so concurrent inserts can't race on a naive MAX() lookup),
-- new contact fields, and audit columns (created_at/updated_at/updated_by).
--
-- Pre-req (already done live, 2026-12-22): de-duplicated vendor names/codes and removed
-- blank rows — see Divine Empire Projects/vendor_master_issues.csv for the before-state.
-- Live max existing numeric code after cleanup = 570, so the sequence is seeded at 571.

-- 1. Rename legacy columns to the new snake_case names.
ALTER TABLE "pfms_vendor-master" RENAME COLUMN "Vendor Code" TO vendor_code;
ALTER TABLE "pfms_vendor-master" RENAME COLUMN "Vendor List" TO vendor_name;

-- 2. New columns. gst_number/contact_number are mandatory going forward (enforced at the
-- API layer, see app/api/dropdowns/route.ts) but left nullable at the DB level since the
-- 465 existing vendors have no such data to backfill.
ALTER TABLE "pfms_vendor-master"
  ADD COLUMN gst_number text,
  ADD COLUMN contact_number text,
  ADD COLUMN email_id text,
  ADD COLUMN created_at timestamp without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN updated_at timestamp without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN updated_by text;

-- 3. id: text -> uuid. Nothing outside this table references pfms_vendor-master.id (only
-- vendor_name is read downstream), so this is a safe, isolated type change. Existing values
-- already look like UUIDs.
ALTER TABLE "pfms_vendor-master" ALTER COLUMN id DROP DEFAULT;
ALTER TABLE "pfms_vendor-master" ALTER COLUMN id TYPE uuid USING id::uuid;
ALTER TABLE "pfms_vendor-master" ALTER COLUMN id SET DEFAULT gen_random_uuid();

-- 4. vendor_name/vendor_code NOT NULL (data is clean as of the 2026-12-22 cleanup).
ALTER TABLE "pfms_vendor-master" ALTER COLUMN vendor_name SET NOT NULL;
ALTER TABLE "pfms_vendor-master" ALTER COLUMN vendor_code SET NOT NULL;

-- 5. Uniqueness: vendor_code is already app-generated and case-stable, so a plain unique
-- constraint suffices. vendor_name uniqueness must be case-insensitive to match the existing
-- ILIKE-based duplicate guard's behavior, so it's a unique index on lower(vendor_name).
ALTER TABLE "pfms_vendor-master" ADD CONSTRAINT pfms_vendor_master_code_unique UNIQUE (vendor_code);
CREATE UNIQUE INDEX pfms_vendor_master_name_unique_ci ON "pfms_vendor-master" (lower(vendor_name));

-- 6. DB-generated vendor_code: V<n>, current_max+1. A sequence (not a SELECT MAX()+1 at
-- insert time) so concurrent inserts can't both compute the same next number.
CREATE SEQUENCE pfms_vendor_code_seq START WITH 571;

CREATE OR REPLACE FUNCTION pfms_vendor_master_set_code()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.vendor_code IS NULL THEN
    NEW.vendor_code := 'V' || nextval('pfms_vendor_code_seq');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_pfms_vendor_master_set_code
BEFORE INSERT ON "pfms_vendor-master"
FOR EACH ROW EXECUTE FUNCTION pfms_vendor_master_set_code();

-- 7. updated_at auto-touch on every UPDATE.
CREATE OR REPLACE FUNCTION pfms_vendor_master_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_pfms_vendor_master_touch_updated_at
BEFORE UPDATE ON "pfms_vendor-master"
FOR EACH ROW EXECUTE FUNCTION pfms_vendor_master_touch_updated_at();

GRANT USAGE, SELECT ON SEQUENCE pfms_vendor_code_seq TO anon, authenticated;

-- Preview-only: the code that WOULD be assigned right now, without consuming the sequence
-- (mirrors generateItemCode's preview pattern for Item Master) — reads the sequence's own
-- last_value/is_called instead of calling nextval(), so it never causes a gap or a stuck
-- reservation even if several people open the Add Vendor modal at once.
CREATE OR REPLACE FUNCTION pfms_preview_next_vendor_code()
RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT 'V' || (last_value + CASE WHEN is_called THEN 1 ELSE 0 END)
  FROM pfms_vendor_code_seq;
$$;

GRANT EXECUTE ON FUNCTION pfms_preview_next_vendor_code() TO anon, authenticated;
