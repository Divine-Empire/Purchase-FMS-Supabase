-- PO Entry stage (Stage 5): true server-side pagination, search, and filter.
-- Replaces app/api/po-entry/route.ts GET, which previously fetched ALL indents with
-- negotiation + approval + update-3-vendors + po-entry (~2,070 ms cold, 149.8 kB History
-- with 713 poTotals keys) on every load.

CREATE OR REPLACE FUNCTION pfms_po_entry_counts(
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
  WITH neg_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", id, "selectedVendorName"
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  u3v_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "vendor1Name", "vendor2Name", "vendor3Name"
    FROM "pfms_update-3-vendors"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  po_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", id, "poNumber"
    FROM "pfms_po-entry"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  cancelled AS (
    SELECT DISTINCT "indentNo"
    FROM "pfms_order-cancellation"
    WHERE "indentNo" IS NOT NULL
  ),
  filtered AS (
    SELECT (p.id IS NOT NULL) AS is_completed
    FROM neg_latest n
    INNER JOIN pfms_indent_generation g ON g."indentNo" = n."indentNo"
    LEFT JOIN u3v_latest u ON u."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    WHERE NOT (p.id IS NULL AND g."indentNo" IN (SELECT "indentNo" FROM cancelled))
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(g.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
      AND (p_location IS NULL OR p_location = 'All' OR g."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        g."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(g."itemName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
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

CREATE OR REPLACE FUNCTION pfms_po_entry_page(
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
  "itemCode" text,
  quantity double precision,
  planned4 timestamp,
  actual4 timestamp,
  "approvedBy" text,
  "selectedVendor" text,
  "finalApprovedBy" text,
  "negotiationRemarks" text,
  "vendor1Name" text,
  "vendor1Rate" double precision,
  "vendor1Terms" text,
  "vendor1DeliveryDate" timestamp,
  "vendor1WarrantyType" text,
  "vendor1Attachment" text,
  "vendor2Name" text,
  "vendor2Rate" double precision,
  "vendor2Terms" text,
  "vendor2DeliveryDate" timestamp,
  "vendor2WarrantyType" text,
  "vendor2Attachment" text,
  "vendor3Name" text,
  "vendor3Rate" double precision,
  "vendor3Terms" text,
  "vendor3DeliveryDate" timestamp,
  "vendor3WarrantyType" text,
  "vendor3Attachment" text,
  "poNumber" text,
  "basicValue" double precision,
  "totalWithTax" double precision,
  "poTotal" double precision,
  hsn text,
  "poCopy" text,
  gst text,
  "pkgAmount" double precision,
  "pkgGST" text,
  "estimatedFollowUpVendor" timestamp,
  "remarksFollowUpVendor" text,
  purchaser text,
  "warehouseLocation" text,
  indent_num_sort bigint
)
LANGUAGE sql STABLE AS $$
  WITH neg_latest AS (
    SELECT DISTINCT ON ("indentNo") *
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  app_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "approvedQty"
    FROM "pfms_indent-approval"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  u3v_latest AS (
    SELECT DISTINCT ON ("indentNo") *
    FROM "pfms_update-3-vendors"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  po_latest AS (
    SELECT DISTINCT ON ("indentNo") *
    FROM "pfms_po-entry"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  po_totals AS (
    SELECT
      "poNumber",
      SUM(COALESCE("totalWithTax", 0)) AS po_total
    FROM "pfms_po-entry"
    WHERE "poNumber" IS NOT NULL AND btrim("poNumber") <> '' AND btrim("poNumber") <> '-'
    GROUP BY "poNumber"
  ),
  cancelled AS (
    SELECT DISTINCT "indentNo"
    FROM "pfms_order-cancellation"
    WHERE "indentNo" IS NOT NULL
  ),
  base AS (
    SELECT
      (g."indentNo" || '-' || n.id::text) AS id,
      n.id AS db_id,
      CASE WHEN p.id IS NOT NULL THEN 'completed' ELSE 'pending' END AS status,
      n."timestamp" AS "createdAt",
      g."indentNo" AS "indentNumber",
      COALESCE(g."timestamp", n."timestamp") AS "timestamp",
      COALESCE(g."itemName", '') AS "itemName",
      COALESCE(g."itemCode", '') AS "itemCode",
      COALESCE(a."approvedQty", 0) AS quantity,
      n."plannedPOEntry" AS planned4,
      p."timestamp" AS actual4,
      COALESCE(n."finalApprovedBy", '') AS "approvedBy",
      COALESCE(n."selectedVendorName", '') AS "selectedVendor",
      COALESCE(n."finalApprovedBy", '') AS "finalApprovedBy",
      COALESCE(n."negotiationRemarks", '') AS "negotiationRemarks",
      COALESCE(u."vendor1Name", '') AS "vendor1Name",
      u."vendor1Rate",
      COALESCE(u."vendor1Terms", '') AS "vendor1Terms",
      u."vendor1DeliveryDate",
      COALESCE(u."vendor1WarrantyType", '') AS "vendor1WarrantyType",
      COALESCE(u."vendor1Attachment", '') AS "vendor1Attachment",
      COALESCE(u."vendor2Name", '') AS "vendor2Name",
      u."vendor2Rate",
      COALESCE(u."vendor2Terms", '') AS "vendor2Terms",
      u."vendor2DeliveryDate",
      COALESCE(u."vendor2WarrantyType", '') AS "vendor2WarrantyType",
      COALESCE(u."vendor2Attachment", '') AS "vendor2Attachment",
      COALESCE(u."vendor3Name", '') AS "vendor3Name",
      u."vendor3Rate",
      COALESCE(u."vendor3Terms", '') AS "vendor3Terms",
      u."vendor3DeliveryDate",
      COALESCE(u."vendor3WarrantyType", '') AS "vendor3WarrantyType",
      COALESCE(u."vendor3Attachment", '') AS "vendor3Attachment",
      COALESCE(p."poNumber", '') AS "poNumber",
      p."basicValue",
      p."totalWithTax",
      pt.po_total AS "poTotal",
      COALESCE(p.hsn, '') AS hsn,
      COALESCE(p."poCopy", '') AS "poCopy",
      COALESCE(p.gst, '') AS gst,
      p."pkgAmount",
      COALESCE(p."pkgGST", '') AS "pkgGST",
      p."estimatedFollowUpVendor",
      COALESCE(p."remarksFollowUpVendor", '') AS "remarksFollowUpVendor",
      g.purchaser,
      COALESCE(g."warehouseLocation", '') AS "warehouseLocation",
      NULLIF(regexp_replace(g."indentNo", '\D', '', 'g'), '')::bigint AS indent_num_sort
    FROM neg_latest n
    INNER JOIN pfms_indent_generation g ON g."indentNo" = n."indentNo"
    LEFT JOIN app_latest a ON a."indentNo" = g."indentNo"
    LEFT JOIN u3v_latest u ON u."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    LEFT JOIN po_totals pt ON pt."poNumber" = p."poNumber"
    WHERE NOT (p.id IS NULL AND g."indentNo" IN (SELECT "indentNo" FROM cancelled))
  )
  SELECT *
  FROM base b
  WHERE b.status = p_tab
    AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(b.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
    AND (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."selectedVendor" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."vendor1Name" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."vendor2Name" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."vendor3Name" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."poNumber" ILIKE '%' || p_search || '%' ESCAPE '\'
    )
  ORDER BY
    CASE WHEN p_sort_desc THEN b.indent_num_sort END DESC NULLS LAST,
    CASE WHEN p_sort_desc THEN b."indentNumber" END DESC,
    CASE WHEN NOT p_sort_desc THEN b.indent_num_sort END ASC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN b."indentNumber" END ASC
  LIMIT p_limit OFFSET p_offset;
$$;

GRANT EXECUTE ON FUNCTION pfms_po_entry_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_po_entry_page(text, text, text, text, text, boolean, int, int) TO anon, authenticated;
