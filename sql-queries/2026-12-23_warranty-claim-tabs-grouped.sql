-- Warranty Claim: 4 tabs (pending / expired / closurePending / history), indent-wise pagination.
-- Replaces pfms_warranty_claim_counts / _pending_page / _claims_page (2026-12-22).
-- Rules:
--   pending  = unclaimed serial, warrantyExpiry >= today (IST); p_expiring_only narrows to today..today+30
--   expired  = unclaimed serial, warrantyExpiry <  today (view-only)
--   serials with no warrantyExpiry are not shown anywhere in this stage
--   closurePending = claim status 'pending'; history = claim status 'closure'
--   cancelled indents are hidden everywhere except history. Search = indent / lift / serial only.

-- Run AFTER this code is deployed (the currently deployed app still calls these):
-- DROP FUNCTION IF EXISTS pfms_warranty_claim_counts(text, text, text, text, boolean);
-- DROP FUNCTION IF EXISTS pfms_warranty_claim_pending_page(text, text, text, text, boolean, boolean, int, int);
-- DROP FUNCTION IF EXISTS pfms_warranty_claim_claims_page(text, text, text, text, text, boolean, int, int);

CREATE OR REPLACE FUNCTION pfms_warranty_claim_rows(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL,
  p_expiring_only boolean DEFAULT false
)
RETURNS TABLE (
  tab text, id text, "indentNo" text, "liftNo" text, "serialCode" text, "serialNo" text,
  "vendorName" text, "itemName" text, "invoiceDate" timestamp, "invoiceNo" text, "invoiceCopy" text,
  "warrantyEnd" timestamp, planned timestamp, actual timestamp, "timestamp" timestamp,
  "issueDescription" text, "photoVideo" text, "claimType" text, status text, "claimedBy" text,
  "closureDate" timestamp, remarks text, purchaser text, "warehouseLocation" text
)
LANGUAGE sql STABLE AS $$
  WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d),
  neg_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "selectedVendorName"
    FROM pfms_negotiation ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  mr_latest AS (
    SELECT DISTINCT ON ("liftNo") "liftNo", "invoiceDate", "invoiceNumber", "billAttachment"
    FROM "pfms_material-received" ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  serials AS (
    SELECT
      CASE WHEN sn."warrantyExpiry" < t.d THEN 'expired' ELSE 'pending' END AS tab,
      ('pending_' || sn."serialNo") AS id,
      i."indentNo", COALESCE(sn."liftNo", '') AS "liftNo", COALESCE(sn."qrLink", '') AS "serialCode",
      COALESCE(sn."serialNo", '') AS "serialNo",
      COALESCE(n."selectedVendorName", '-') AS "vendorName", COALESCE(i."itemName", '-') AS "itemName",
      m."invoiceDate", COALESCE(m."invoiceNumber", '') AS "invoiceNo", COALESCE(m."billAttachment", '') AS "invoiceCopy",
      sn."warrantyExpiry" AS "warrantyEnd", sn."plannedWarrantyClaim" AS planned, NULL::timestamp AS actual,
      NULL::timestamp AS "timestamp", ''::text AS "issueDescription", ''::text AS "photoVideo", ''::text AS "claimType",
      ''::text AS status, ''::text AS "claimedBy", NULL::timestamp AS "closureDate", ''::text AS remarks,
      i.purchaser, COALESCE(i."warehouseLocation", '') AS "warehouseLocation"
    FROM "pfms_serial-number" sn
    CROSS JOIN today t
    JOIN pfms_lift l ON l."liftNo" = sn."liftNo"
    JOIN pfms_indent_generation i ON i."indentNo" = l."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = i."indentNo"
    LEFT JOIN mr_latest m ON m."liftNo" = l."liftNo"
    WHERE sn."plannedWarrantyClaim" IS NOT NULL
      AND sn."warrantyExpiry" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM "pfms_warranty-claim" wc WHERE wc."serialNo" = sn."serialNo")
      -- NOT EXISTS, not NOT IN: inside the page function this runs as a generic plan where NOT IN went unhashed (~6s)
      AND NOT EXISTS (SELECT 1 FROM "pfms_order-cancellation" oc WHERE oc."indentNo" = i."indentNo")
      -- expiring filter: end date up to today+30 (inclusive); expired rows already satisfy it
      AND (NOT COALESCE(p_expiring_only, false) OR sn."warrantyExpiry" < t.d + 31)
  ),
  claims AS (
    SELECT
      CASE WHEN LOWER(wc.status) = 'pending' THEN 'closurePending' ELSE 'history' END AS tab,
      wc.id, i."indentNo", COALESCE(sn."liftNo", '') AS "liftNo", COALESCE(sn."qrLink", '') AS "serialCode",
      COALESCE(wc."serialNo", '') AS "serialNo",
      COALESCE(n."selectedVendorName", '-') AS "vendorName", COALESCE(i."itemName", '-') AS "itemName",
      m."invoiceDate", COALESCE(wc."invoiceNo", '') AS "invoiceNo", COALESCE(wc."invoiceCopy", '') AS "invoiceCopy",
      sn."warrantyExpiry" AS "warrantyEnd", wc."plannedClosure" AS planned, wc."closureDate" AS actual,
      wc."timestamp", COALESCE(wc."issueDescription", '') AS "issueDescription", COALESCE(wc."photoVideo", '') AS "photoVideo",
      COALESCE(wc."claimType", '') AS "claimType", COALESCE(wc.status, 'Pending') AS status,
      COALESCE(wc."claimedBy", '') AS "claimedBy", wc."closureDate", COALESCE(wc.remarks, '') AS remarks,
      i.purchaser, COALESCE(i."warehouseLocation", '') AS "warehouseLocation"
    FROM "pfms_warranty-claim" wc
    JOIN "pfms_serial-number" sn ON sn."serialNo" = wc."serialNo"
    JOIN pfms_lift l ON l."liftNo" = sn."liftNo"
    JOIN pfms_indent_generation i ON i."indentNo" = l."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = i."indentNo"
    LEFT JOIN mr_latest m ON m."liftNo" = l."liftNo"
    WHERE LOWER(COALESCE(wc.status, '')) IN ('pending', 'closure')
      AND (LOWER(wc.status) = 'closure'
           OR NOT EXISTS (SELECT 1 FROM "pfms_order-cancellation" oc WHERE oc."indentNo" = i."indentNo"))
  )
  SELECT * FROM (SELECT * FROM serials UNION ALL SELECT * FROM claims) r
  WHERE (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL'
         OR UPPER(TRIM(COALESCE(r.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
    AND (p_location IS NULL OR p_location = 'All' OR r."warehouseLocation" = p_location)
    AND (p_search IS NULL OR p_search = ''
         OR r."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\'
         OR r."liftNo" ILIKE '%' || p_search || '%' ESCAPE '\'
         OR r."serialNo" ILIKE '%' || p_search || '%' ESCAPE '\');
$$;

-- One call: per-tab serial counts + one page of indent groups (p_limit/p_offset count indents).
CREATE OR REPLACE FUNCTION pfms_warranty_claim_page(
  p_tab text,
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL,
  p_expiring_only boolean DEFAULT false,
  p_sort_desc boolean DEFAULT false,
  p_limit int DEFAULT 25,
  p_offset int DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH r AS MATERIALIZED (
    SELECT * FROM pfms_warranty_claim_rows(p_role, p_access, p_location, p_search, p_expiring_only)
  ),
  groups AS (
    SELECT "indentNo", NULLIF(regexp_replace("indentNo", '\D', '', 'g'), '')::numeric AS num
    FROM r WHERE tab = p_tab GROUP BY "indentNo"
  ),
  page_groups AS (
    SELECT "indentNo", row_number() OVER () AS ord FROM (
      SELECT "indentNo" FROM groups
      ORDER BY
        CASE WHEN p_sort_desc THEN num END DESC NULLS LAST,
        CASE WHEN p_sort_desc THEN "indentNo" END DESC,
        CASE WHEN NOT p_sort_desc THEN num END ASC NULLS LAST,
        CASE WHEN NOT p_sort_desc THEN "indentNo" END ASC
      LIMIT p_limit OFFSET p_offset
    ) x
  )
  SELECT jsonb_build_object(
    'pendingCount',        (SELECT count(*) FROM r WHERE tab = 'pending'),
    'expiredCount',        (SELECT count(*) FROM r WHERE tab = 'expired'),
    'closurePendingCount', (SELECT count(*) FROM r WHERE tab = 'closurePending'),
    'historyCount',        (SELECT count(*) FROM r WHERE tab = 'history'),
    'groupCount',          (SELECT count(*) FROM groups),
    'rows', COALESCE((
      SELECT jsonb_agg(to_jsonb(r) - 'tab' ORDER BY pg.ord, r."serialNo", r.id)
      FROM r JOIN page_groups pg ON pg."indentNo" = r."indentNo"
      WHERE r.tab = p_tab
    ), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION pfms_warranty_claim_rows(text, text, text, text, boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_warranty_claim_page(text, text, text, text, text, boolean, boolean, int, int) TO anon, authenticated;
