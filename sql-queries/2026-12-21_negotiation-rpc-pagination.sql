-- Vendor Negotiation stage (Stage 4): true server-side pagination, search, and filter.
-- Replaces app/api/negotiation/route.ts GET, which previously fetched ALL update-3-vendors
-- + negotiations (~2.47 MB) on every cold load.

CREATE OR REPLACE FUNCTION pfms_negotiation_counts(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  pending_count bigint,
  history_count bigint
)
LANGUAGE sql STABLE AS $$
  WITH u3v_latest AS (
    SELECT DISTINCT ON ("indentNo")
      "indentNo", id, "vendor1Name", "vendor2Name", "vendor3Name"
    FROM "pfms_update-3-vendors"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  neg_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", id, "selectedVendorName"
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  po_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "poNumber"
    FROM "pfms_po-entry"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  cancelled AS (
    SELECT DISTINCT "indentNo"
    FROM "pfms_order-cancellation"
    WHERE "indentNo" IS NOT NULL
  ),
  filtered AS (
    SELECT (n.id IS NOT NULL) AS is_completed
    FROM u3v_latest u
    INNER JOIN pfms_indent_generation g ON g."indentNo" = u."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    WHERE NOT (n.id IS NULL AND g."indentNo" IN (SELECT "indentNo" FROM cancelled))
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(g.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
      AND (p_location IS NULL OR p_location = 'All' OR g."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        g."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        g."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(n."selectedVendorName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(u."vendor1Name", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(u."vendor2Name", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(u."vendor3Name", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(p."poNumber", '') ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  )
  SELECT
    COUNT(*) FILTER (WHERE NOT is_completed) AS pending_count,
    COUNT(*) FILTER (WHERE is_completed) AS history_count
  FROM filtered;
$$;

CREATE OR REPLACE FUNCTION pfms_negotiation_page(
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
  id text,
  db_id uuid,
  status text,
  "createdAt" timestamp,
  "indentNumber" text,
  "timestamp" timestamp,
  "itemName" text,
  quantity double precision,
  planned3 timestamp,
  actual3 timestamp,
  "vendor1Name" text,
  "vendor1Rate" double precision,
  "vendor1Terms" text,
  "vendor1DeliveryDate" timestamp,
  "vendor1WarrantyType" text,
  "vendor1WarrantyFrom" timestamp,
  "vendor1WarrantyTo" timestamp,
  "vendor1Attachment" text,
  "vendor2Name" text,
  "vendor2Rate" double precision,
  "vendor2Terms" text,
  "vendor2DeliveryDate" timestamp,
  "vendor2WarrantyType" text,
  "vendor2WarrantyFrom" timestamp,
  "vendor2WarrantyTo" timestamp,
  "vendor2Attachment" text,
  "vendor3Name" text,
  "vendor3Rate" double precision,
  "vendor3Terms" text,
  "vendor3DeliveryDate" timestamp,
  "vendor3WarrantyType" text,
  "vendor3WarrantyFrom" timestamp,
  "vendor3WarrantyTo" timestamp,
  "vendor3Attachment" text,
  "selectedVendorName" text,
  "finalApprovedBy" text,
  "negotiationRemarks" text,
  purchaser text,
  "warehouseLocation" text,
  indent_num_sort bigint
)
LANGUAGE sql STABLE AS $$
  WITH u3v_latest AS (
    SELECT DISTINCT ON ("indentNo") *
    FROM "pfms_update-3-vendors"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  app_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "approvedQty"
    FROM "pfms_indent-approval"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  neg_latest AS (
    SELECT DISTINCT ON ("indentNo") *
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  po_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "poNumber"
    FROM "pfms_po-entry"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  cancelled AS (
    SELECT DISTINCT "indentNo"
    FROM "pfms_order-cancellation"
    WHERE "indentNo" IS NOT NULL
  ),
  base AS (
    SELECT
      (g."indentNo" || '-' || u.id::text) AS id,
      u.id AS db_id,
      CASE WHEN n.id IS NOT NULL THEN 'completed' ELSE 'pending' END AS status,
      u."timestamp" AS "createdAt",
      g."indentNo" AS "indentNumber",
      COALESCE(g."timestamp", u."timestamp") AS "timestamp",
      COALESCE(g."itemName", '') AS "itemName",
      COALESCE(a."approvedQty", 0) AS quantity,
      u."plannedNegotiation" AS planned3,
      n."timestamp" AS actual3,
      COALESCE(u."vendor1Name", '') AS "vendor1Name",
      u."vendor1Rate",
      COALESCE(u."vendor1Terms", '') AS "vendor1Terms",
      u."vendor1DeliveryDate",
      COALESCE(u."vendor1WarrantyType", '') AS "vendor1WarrantyType",
      u."vendor1WarrantyFrom",
      u."vendor1WarrantyTo",
      COALESCE(u."vendor1Attachment", '') AS "vendor1Attachment",
      COALESCE(u."vendor2Name", '') AS "vendor2Name",
      u."vendor2Rate",
      COALESCE(u."vendor2Terms", '') AS "vendor2Terms",
      u."vendor2DeliveryDate",
      COALESCE(u."vendor2WarrantyType", '') AS "vendor2WarrantyType",
      u."vendor2WarrantyFrom",
      u."vendor2WarrantyTo",
      COALESCE(u."vendor2Attachment", '') AS "vendor2Attachment",
      COALESCE(u."vendor3Name", '') AS "vendor3Name",
      u."vendor3Rate",
      COALESCE(u."vendor3Terms", '') AS "vendor3Terms",
      u."vendor3DeliveryDate",
      COALESCE(u."vendor3WarrantyType", '') AS "vendor3WarrantyType",
      u."vendor3WarrantyFrom",
      u."vendor3WarrantyTo",
      COALESCE(u."vendor3Attachment", '') AS "vendor3Attachment",
      COALESCE(n."selectedVendorName", '') AS "selectedVendorName",
      COALESCE(n."finalApprovedBy", '') AS "finalApprovedBy",
      COALESCE(n."negotiationRemarks", '') AS "negotiationRemarks",
      g.purchaser,
      COALESCE(g."warehouseLocation", '') AS "warehouseLocation",
      NULLIF(regexp_replace(g."indentNo", '\D', '', 'g'), '')::bigint AS indent_num_sort,
      COALESCE(p."poNumber", '') AS po_number
    FROM u3v_latest u
    INNER JOIN pfms_indent_generation g ON g."indentNo" = u."indentNo"
    LEFT JOIN app_latest a ON a."indentNo" = g."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    WHERE NOT (n.id IS NULL AND g."indentNo" IN (SELECT "indentNo" FROM cancelled))
  )
  SELECT
    b.id, b.db_id, b.status, b."createdAt", b."indentNumber", b."timestamp",
    b."itemName", b.quantity, b.planned3, b.actual3,
    b."vendor1Name", b."vendor1Rate", b."vendor1Terms", b."vendor1DeliveryDate",
    b."vendor1WarrantyType", b."vendor1WarrantyFrom", b."vendor1WarrantyTo", b."vendor1Attachment",
    b."vendor2Name", b."vendor2Rate", b."vendor2Terms", b."vendor2DeliveryDate",
    b."vendor2WarrantyType", b."vendor2WarrantyFrom", b."vendor2WarrantyTo", b."vendor2Attachment",
    b."vendor3Name", b."vendor3Rate", b."vendor3Terms", b."vendor3DeliveryDate",
    b."vendor3WarrantyType", b."vendor3WarrantyFrom", b."vendor3WarrantyTo", b."vendor3Attachment",
    b."selectedVendorName", b."finalApprovedBy", b."negotiationRemarks",
    b.purchaser, b."warehouseLocation", b.indent_num_sort
  FROM base b
  WHERE b.status = p_tab
    AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(b.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
    AND (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."selectedVendorName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."vendor1Name" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."vendor2Name" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."vendor3Name" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b.po_number ILIKE '%' || p_search || '%' ESCAPE '\'
    )
  ORDER BY
    CASE WHEN p_sort_desc THEN b.indent_num_sort END DESC NULLS LAST,
    CASE WHEN p_sort_desc THEN b."indentNumber" END DESC,
    CASE WHEN NOT p_sort_desc THEN b.indent_num_sort END ASC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN b."indentNumber" END ASC
  LIMIT p_limit OFFSET p_offset;
$$;

GRANT EXECUTE ON FUNCTION pfms_negotiation_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_negotiation_page(text, text, text, text, text, boolean, int, int) TO anon, authenticated;
