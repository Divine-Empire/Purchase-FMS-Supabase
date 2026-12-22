-- Replaces pfms_serial_generation_feed VIEW with two parameterized RPC functions.
-- Both share the same base join + cancellation-exclusion logic the view had; kept
-- duplicated across the two functions (not refactored into a shared view/function)
-- since Postgres SQL functions can't easily share a CTE across functions, and this
-- is the whole point of the change (no persistent view object at all).

CREATE OR REPLACE FUNCTION pfms_serial_generation_page(
  p_tab text,
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL,
  p_sort_desc boolean DEFAULT false,
  p_limit int DEFAULT 25,
  p_offset int DEFAULT 0
)
RETURNS TABLE (
  receipt_id text,
  "liftNo" text,
  "receivedQty" double precision,
  "invoiceNumber" text,
  "invoiceDate" timestamp,
  "billAttachment" text,
  "qcRequired" text,
  "receiptTimestamp" timestamp,
  "indentNo" text,
  "plannedSerialGen" timestamp,
  "itemName" text,
  purchaser text,
  "warehouseLocation" text,
  "selectedVendorName" text,
  "poNumber" text,
  "poCopy" text,
  serial_count bigint,
  first_serial_timestamp timestamp,
  status text,
  indent_num_sort bigint,
  "receiptWarrantyExpiry" timestamp,
  "productExpiryDate" timestamp
)
LANGUAGE sql STABLE AS $$
  WITH base AS (
    SELECT
      mr.id AS receipt_id,
      mr."liftNo",
      mr."receivedQty",
      mr."invoiceNumber",
      mr."invoiceDate",
      mr."billAttachment",
      mr."qcRequired",
      mr."timestamp" AS "receiptTimestamp",
      l."indentNo",
      l."plannedSerialGen",
      ig."itemName",
      ig.purchaser,
      ig."warehouseLocation",
      neg."selectedVendorName",
      po."poNumber",
      po."poCopy",
      COALESCE(sc.serial_count, 0::bigint) AS serial_count,
      sc.first_serial_timestamp,
      CASE WHEN COALESCE(sc.serial_count, 0::bigint) > 0 THEN 'history' ELSE 'pending' END AS status,
      NULLIF(regexp_replace(l."indentNo", '\D', '', 'g'), '')::bigint AS indent_num_sort,
      mr."warrantyExpiry" AS "receiptWarrantyExpiry",
      mr."productExpiryDate"
    FROM "pfms_material-received" mr
    JOIN pfms_lift l ON l."liftNo" = mr."liftNo"
    JOIN pfms_indent_generation ig ON ig."indentNo" = l."indentNo"
    LEFT JOIN pfms_negotiation neg ON neg."indentNo" = ig."indentNo"
    LEFT JOIN "pfms_po-entry" po ON po."indentNo" = ig."indentNo"
    LEFT JOIN (
      SELECT "liftNo", count(*) AS serial_count, min("timestamp") AS first_serial_timestamp
      FROM "pfms_serial-number"
      GROUP BY "liftNo"
    ) sc ON sc."liftNo" = mr."liftNo"
    WHERE NOT EXISTS (SELECT 1 FROM "pfms_order-cancellation" oc WHERE oc."indentNo" = ig."indentNo")
  )
  SELECT b.receipt_id, b."liftNo", b."receivedQty", b."invoiceNumber", b."invoiceDate", b."billAttachment",
         b."qcRequired", b."receiptTimestamp", b."indentNo", b."plannedSerialGen", b."itemName", b.purchaser,
         b."warehouseLocation", b."selectedVendorName", b."poNumber", b."poCopy", b.serial_count,
         b.first_serial_timestamp, b.status, b.indent_num_sort, b."receiptWarrantyExpiry", b."productExpiryDate"
  FROM base b
  WHERE b.status = p_tab
    AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(b.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
    AND (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNo" ILIKE '%' || p_search || '%' OR
      b."itemName" ILIKE '%' || p_search || '%' OR
      b."selectedVendorName" ILIKE '%' || p_search || '%' OR
      b."poNumber" ILIKE '%' || p_search || '%' OR
      b."invoiceNumber" ILIKE '%' || p_search || '%'
    )
  ORDER BY
    CASE WHEN p_sort_desc THEN b.indent_num_sort END DESC NULLS LAST,
    CASE WHEN p_sort_desc THEN b."indentNo" END DESC,
    CASE WHEN NOT p_sort_desc THEN b.indent_num_sort END ASC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN b."indentNo" END ASC
  LIMIT p_limit OFFSET p_offset;
$$;

CREATE OR REPLACE FUNCTION pfms_serial_generation_counts(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL
)
RETURNS TABLE (pending_count bigint, history_count bigint)
LANGUAGE sql STABLE AS $$
  WITH base AS (
    SELECT
      ig.purchaser,
      ig."warehouseLocation",
      l."indentNo",
      ig."itemName",
      neg."selectedVendorName",
      po."poNumber",
      mr."invoiceNumber",
      CASE WHEN COALESCE(sc.serial_count, 0::bigint) > 0 THEN 'history' ELSE 'pending' END AS status
    FROM "pfms_material-received" mr
    JOIN pfms_lift l ON l."liftNo" = mr."liftNo"
    JOIN pfms_indent_generation ig ON ig."indentNo" = l."indentNo"
    LEFT JOIN pfms_negotiation neg ON neg."indentNo" = ig."indentNo"
    LEFT JOIN "pfms_po-entry" po ON po."indentNo" = ig."indentNo"
    LEFT JOIN (
      SELECT "liftNo", count(*) AS serial_count
      FROM "pfms_serial-number"
      GROUP BY "liftNo"
    ) sc ON sc."liftNo" = mr."liftNo"
    WHERE NOT EXISTS (SELECT 1 FROM "pfms_order-cancellation" oc WHERE oc."indentNo" = ig."indentNo")
  ),
  filtered AS (
    SELECT * FROM base b
    WHERE (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(b.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
      AND (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        b."indentNo" ILIKE '%' || p_search || '%' OR
        b."itemName" ILIKE '%' || p_search || '%' OR
        b."selectedVendorName" ILIKE '%' || p_search || '%' OR
        b."poNumber" ILIKE '%' || p_search || '%' OR
        b."invoiceNumber" ILIKE '%' || p_search || '%'
      )
  )
  SELECT
    COUNT(*) FILTER (WHERE status = 'pending') AS pending_count,
    COUNT(*) FILTER (WHERE status = 'history') AS history_count
  FROM filtered;
$$;

GRANT EXECUTE ON FUNCTION pfms_serial_generation_page(text, text, text, text, text, boolean, int, int) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_serial_generation_counts(text, text, text, text) TO anon, authenticated;

-- Run after verifying the RPCs match the old view's output:
-- DROP VIEW IF EXISTS pfms_serial_generation_feed;
