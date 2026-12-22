-- Warranty Claim stage: true server-side pagination, search, filter, and anti-join.
-- Replaces app/api/warranty-claim/route.ts GET, which previously executed 16+ sequential
-- PostgREST range() fetches (~15,100 serials) three times on mount (8.80s + 5.31s + 4.52s).

CREATE OR REPLACE FUNCTION pfms_warranty_claim_counts(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL,
  p_expiring_only boolean DEFAULT false
)
RETURNS TABLE (
  pending_count bigint,
  closure_pending_count bigint,
  history_count bigint
)
LANGUAGE sql STABLE AS $$
  WITH cancelled AS (
    SELECT DISTINCT "indentNo"
    FROM "pfms_order-cancellation"
    WHERE "indentNo" IS NOT NULL
  ),
  neg_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "selectedVendorName"
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  mr_latest AS (
    SELECT DISTINCT ON ("liftNo") "liftNo", "invoiceNumber"
    FROM "pfms_material-received"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  pending_filtered AS (
    SELECT 1
    FROM "pfms_serial-number" sn
    JOIN pfms_lift l ON l."liftNo" = sn."liftNo"
    JOIN pfms_indent_generation i ON i."indentNo" = l."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = i."indentNo"
    LEFT JOIN mr_latest m ON m."liftNo" = l."liftNo"
    WHERE sn."plannedWarrantyClaim" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "pfms_warranty-claim" wc WHERE wc."serialNo" = sn."serialNo"
      )
      AND i."indentNo" NOT IN (SELECT "indentNo" FROM cancelled)
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(i.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
      AND (p_location IS NULL OR p_location = 'All' OR i."warehouseLocation" = p_location)
      AND (
        NOT COALESCE(p_expiring_only, false)
        OR (sn."warrantyExpiry" IS NOT NULL AND sn."warrantyExpiry" <= (NOW() + INTERVAL '1 month'))
      )
      AND (
        p_search IS NULL OR p_search = '' OR
        i."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(i."itemName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(n."selectedVendorName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(sn."serialNo", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(m."invoiceNumber", '') ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  ),
  claims_filtered AS (
    SELECT LOWER(COALESCE(wc.status, '')) AS st,
           COALESCE(NULLIF(wc."invoiceNo", ''), i."indentNo") AS eff_indent,
           i."indentNo" AS raw_indent
    FROM "pfms_warranty-claim" wc
    JOIN "pfms_serial-number" sn ON sn."serialNo" = wc."serialNo"
    JOIN pfms_lift l ON l."liftNo" = sn."liftNo"
    JOIN pfms_indent_generation i ON i."indentNo" = l."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = i."indentNo"
    WHERE (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(i.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
      AND (p_location IS NULL OR p_location = 'All' OR i."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        COALESCE(NULLIF(wc."invoiceNo", ''), i."indentNo") ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(i."itemName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(n."selectedVendorName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(wc."serialNo", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(wc."invoiceNo", '') ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  )
  SELECT
    (SELECT COUNT(*) FROM pending_filtered) AS pending_count,
    (SELECT COUNT(*) FROM claims_filtered WHERE st = 'pending' AND raw_indent NOT IN (SELECT "indentNo" FROM cancelled)) AS closure_pending_count,
    (SELECT COUNT(*) FROM claims_filtered WHERE st = 'closure') AS history_count;
$$;

CREATE OR REPLACE FUNCTION pfms_warranty_claim_pending_page(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL,
  p_expiring_only boolean DEFAULT false,
  p_sort_desc boolean DEFAULT false,
  p_limit int DEFAULT 25,
  p_offset int DEFAULT 0
)
RETURNS TABLE (
  id text,
  "indentNo" text,
  "liftNo" text,
  "serialCode" text,
  "serialNo" text,
  "vendorName" text,
  "itemName" text,
  "invoiceDate" timestamp,
  "invoiceNo" text,
  "invoiceCopy" text,
  "warrantyEnd" timestamp,
  planned timestamp,
  purchaser text,
  "warehouseLocation" text
)
LANGUAGE sql STABLE AS $$
  WITH cancelled AS (
    SELECT DISTINCT "indentNo"
    FROM "pfms_order-cancellation"
    WHERE "indentNo" IS NOT NULL
  ),
  neg_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "selectedVendorName"
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  mr_latest AS (
    SELECT DISTINCT ON ("liftNo") "liftNo", "invoiceDate", "invoiceNumber", "billAttachment"
    FROM "pfms_material-received"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  filtered AS (
    SELECT
      ('pending_' || sn."serialNo") AS id,
      COALESCE(i."indentNo", '') AS "indentNo",
      COALESCE(sn."liftNo", '') AS "liftNo",
      COALESCE(sn."qrLink", '') AS "serialCode",
      COALESCE(sn."serialNo", '') AS "serialNo",
      COALESCE(n."selectedVendorName", '-') AS "vendorName",
      COALESCE(i."itemName", '-') AS "itemName",
      m."invoiceDate",
      COALESCE(m."invoiceNumber", '') AS "invoiceNo",
      COALESCE(m."billAttachment", '') AS "invoiceCopy",
      sn."warrantyExpiry" AS "warrantyEnd",
      sn."plannedWarrantyClaim" AS planned,
      i.purchaser,
      COALESCE(i."warehouseLocation", '') AS "warehouseLocation",
      NULLIF(regexp_replace(i."indentNo", '\D', '', 'g'), '')::bigint AS indent_num_sort
    FROM "pfms_serial-number" sn
    JOIN pfms_lift l ON l."liftNo" = sn."liftNo"
    JOIN pfms_indent_generation i ON i."indentNo" = l."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = i."indentNo"
    LEFT JOIN mr_latest m ON m."liftNo" = l."liftNo"
    WHERE sn."plannedWarrantyClaim" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "pfms_warranty-claim" wc WHERE wc."serialNo" = sn."serialNo"
      )
      AND i."indentNo" NOT IN (SELECT "indentNo" FROM cancelled)
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(i.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
      AND (p_location IS NULL OR p_location = 'All' OR i."warehouseLocation" = p_location)
      AND (
        NOT COALESCE(p_expiring_only, false)
        OR (sn."warrantyExpiry" IS NOT NULL AND sn."warrantyExpiry" <= (NOW() + INTERVAL '1 month'))
      )
      AND (
        p_search IS NULL OR p_search = '' OR
        i."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(i."itemName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(n."selectedVendorName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(sn."serialNo", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(m."invoiceNumber", '') ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  )
  SELECT
    f.id, f."indentNo", f."liftNo", f."serialCode", f."serialNo",
    f."vendorName", f."itemName", f."invoiceDate", f."invoiceNo", f."invoiceCopy",
    f."warrantyEnd", f.planned, f.purchaser, f."warehouseLocation"
  FROM filtered f
  ORDER BY
    CASE WHEN p_sort_desc THEN f.indent_num_sort END DESC NULLS LAST,
    CASE WHEN p_sort_desc THEN f."indentNo" END DESC,
    CASE WHEN NOT p_sort_desc THEN f.indent_num_sort END ASC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN f."indentNo" END ASC,
    f."serialNo" ASC
  LIMIT p_limit OFFSET p_offset;
$$;

CREATE OR REPLACE FUNCTION pfms_warranty_claim_claims_page(
  p_status text,
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL,
  p_sort_desc boolean DEFAULT false,
  p_limit int DEFAULT 25,
  p_offset int DEFAULT 0
)
RETURNS TABLE (
  id text,
  "timestamp" timestamp,
  "indentNo" text,
  "liftNo" text,
  "serialCode" text,
  "serialNo" text,
  "invoiceNo" text,
  "issueDescription" text,
  "invoiceCopy" text,
  "photoVideo" text,
  "claimType" text,
  status text,
  "claimedBy" text,
  "plannedClosure" timestamp,
  "closureDate" timestamp,
  remarks text,
  "vendorName" text,
  "itemName" text,
  "warrantyEnd" timestamp,
  "invoiceDate" timestamp,
  planned timestamp,
  actual timestamp,
  purchaser text,
  "warehouseLocation" text
)
LANGUAGE sql STABLE AS $$
  WITH cancelled AS (
    SELECT DISTINCT "indentNo"
    FROM "pfms_order-cancellation"
    WHERE "indentNo" IS NOT NULL
  ),
  neg_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "selectedVendorName"
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  mr_latest AS (
    SELECT DISTINCT ON ("liftNo") "liftNo", "invoiceDate"
    FROM "pfms_material-received"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  filtered AS (
    SELECT
      wc.id,
      wc."timestamp",
      COALESCE(NULLIF(wc."invoiceNo", ''), i."indentNo", '') AS "indentNo",
      COALESCE(sn."liftNo", '') AS "liftNo",
      COALESCE(sn."qrLink", '') AS "serialCode",
      COALESCE(wc."serialNo", '') AS "serialNo",
      COALESCE(wc."invoiceNo", '') AS "invoiceNo",
      COALESCE(wc."issueDescription", '') AS "issueDescription",
      COALESCE(wc."invoiceCopy", '') AS "invoiceCopy",
      COALESCE(wc."photoVideo", '') AS "photoVideo",
      COALESCE(wc."claimType", '') AS "claimType",
      COALESCE(wc.status, 'Pending') AS status,
      COALESCE(wc."claimedBy", '') AS "claimedBy",
      wc."plannedClosure",
      wc."closureDate",
      COALESCE(wc.remarks, '') AS remarks,
      COALESCE(n."selectedVendorName", '-') AS "vendorName",
      COALESCE(i."itemName", '-') AS "itemName",
      sn."warrantyExpiry" AS "warrantyEnd",
      m."invoiceDate",
      wc."plannedClosure" AS planned,
      wc."closureDate" AS actual,
      i.purchaser,
      COALESCE(i."warehouseLocation", '') AS "warehouseLocation",
      NULLIF(regexp_replace(COALESCE(NULLIF(wc."invoiceNo", ''), i."indentNo", ''), '\D', '', 'g'), '')::bigint AS indent_num_sort
    FROM "pfms_warranty-claim" wc
    JOIN "pfms_serial-number" sn ON sn."serialNo" = wc."serialNo"
    JOIN pfms_lift l ON l."liftNo" = sn."liftNo"
    JOIN pfms_indent_generation i ON i."indentNo" = l."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = i."indentNo"
    LEFT JOIN mr_latest m ON m."liftNo" = l."liftNo"
    WHERE LOWER(COALESCE(wc.status, '')) = LOWER(p_status)
      AND (LOWER(p_status) <> 'pending' OR COALESCE(i."indentNo", '') NOT IN (SELECT "indentNo" FROM cancelled))
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(i.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
      AND (p_location IS NULL OR p_location = 'All' OR i."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        COALESCE(NULLIF(wc."invoiceNo", ''), i."indentNo", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(i."itemName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(n."selectedVendorName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(wc."serialNo", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(wc."invoiceNo", '') ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  )
  SELECT
    f.id, f."timestamp", f."indentNo", f."liftNo", f."serialCode", f."serialNo",
    f."invoiceNo", f."issueDescription", f."invoiceCopy", f."photoVideo", f."claimType",
    f.status, f."claimedBy", f."plannedClosure", f."closureDate", f.remarks,
    f."vendorName", f."itemName", f."warrantyEnd", f."invoiceDate", f.planned,
    f.actual, f.purchaser, f."warehouseLocation"
  FROM filtered f
  ORDER BY
    CASE WHEN p_sort_desc THEN f.indent_num_sort END DESC NULLS LAST,
    CASE WHEN p_sort_desc THEN f."indentNo" END DESC,
    CASE WHEN NOT p_sort_desc THEN f.indent_num_sort END ASC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN f."indentNo" END ASC,
    f.id ASC
  LIMIT p_limit OFFSET p_offset;
$$;

GRANT EXECUTE ON FUNCTION pfms_warranty_claim_counts(text, text, text, text, boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_warranty_claim_pending_page(text, text, text, text, boolean, boolean, int, int) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_warranty_claim_claims_page(text, text, text, text, text, boolean, int, int) TO anon, authenticated;
