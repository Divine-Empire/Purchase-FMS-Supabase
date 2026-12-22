-- Update 3 Vendors stage (Stage 3): true server-side pagination, search, and filter.
-- Replaces app/api/update-3-vendors/route.ts GET, which previously fetched ALL approved
-- indents + update-3-vendors (~2.55 MB, ~7.9s) on every cold load.

CREATE OR REPLACE FUNCTION pfms_update_3_vendors_counts(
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
  WITH app_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", status, "vendorType"
    FROM "pfms_indent-approval"
    WHERE LOWER(COALESCE(status, '')) = 'approved'
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  u3v_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", id, "vendor1Name", "vendor2Name", "vendor3Name"
    FROM "pfms_update-3-vendors"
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
    SELECT (u.id IS NOT NULL) AS is_completed
    FROM app_latest a
    INNER JOIN pfms_indent_generation g ON g."indentNo" = a."indentNo"
    LEFT JOIN u3v_latest u ON u."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    WHERE NOT (u.id IS NULL AND g."indentNo" IN (SELECT "indentNo" FROM cancelled))
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR g.purchaser ILIKE p_access)
      AND (p_location IS NULL OR p_location = 'All' OR g."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        g."indentNo" ILIKE '%' || p_search || '%' OR
        g."itemName" ILIKE '%' || p_search || '%' OR
        COALESCE(u."vendor1Name", '') ILIKE '%' || p_search || '%' OR
        COALESCE(u."vendor2Name", '') ILIKE '%' || p_search || '%' OR
        COALESCE(u."vendor3Name", '') ILIKE '%' || p_search || '%' OR
        COALESCE(a."vendorType", '') ILIKE '%' || p_search || '%' OR
        COALESCE(p."poNumber", '') ILIKE '%' || p_search || '%'
      )
  )
  SELECT
    COUNT(*) FILTER (WHERE NOT is_completed) AS pending_count,
    COUNT(*) FILTER (WHERE is_completed) AS history_count
  FROM filtered;
$$;

CREATE OR REPLACE FUNCTION pfms_update_3_vendors_page(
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
  "createdBy" text,
  category text,
  "itemName" text,
  quantity double precision,
  "warehouseLocation" text,
  "itemCode" text,
  "leadTime" integer,
  planned2 timestamp,
  actual2 timestamp,
  "approvalStatus" text,
  "approvedQty" double precision,
  "vendorType" text,
  remarks text,
  img text,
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
  purchaser text,
  indent_num_sort bigint
)
LANGUAGE sql STABLE AS $$
  WITH app_latest AS (
    SELECT DISTINCT ON ("indentNo")
      "indentNo", "timestamp", "plannedUpdateVendors", status, "approvedQty",
      "vendorType", remarks, "imgOptional"
    FROM "pfms_indent-approval"
    WHERE LOWER(COALESCE(status, '')) = 'approved'
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  u3v_latest AS (
    SELECT DISTINCT ON ("indentNo") *
    FROM "pfms_update-3-vendors"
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
      (g."indentNo" || '-' || g.id::text) AS id,
      u.id AS db_id,
      CASE WHEN u.id IS NOT NULL THEN 'completed' ELSE 'pending' END AS status,
      a."timestamp" AS "createdAt",
      g."indentNo" AS "indentNumber",
      g."timestamp",
      g."createdBy",
      g.category,
      g."itemName",
      g.quantity,
      g."warehouseLocation",
      g."itemCode",
      g."leadTime",
      a."plannedUpdateVendors" AS planned2,
      u."timestamp" AS actual2,
      a.status AS "approvalStatus",
      a."approvedQty",
      a."vendorType",
      a.remarks,
      COALESCE(NULLIF(g.attachment, ''), a."imgOptional", '') AS img,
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
      g.purchaser,
      NULLIF(regexp_replace(g."indentNo", '\D', '', 'g'), '')::bigint AS indent_num_sort,
      COALESCE(p."poNumber", '') AS po_number
    FROM app_latest a
    INNER JOIN pfms_indent_generation g ON g."indentNo" = a."indentNo"
    LEFT JOIN u3v_latest u ON u."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    WHERE NOT (u.id IS NULL AND g."indentNo" IN (SELECT "indentNo" FROM cancelled))
  )
  SELECT
    b.id, b.db_id, b.status, b."createdAt", b."indentNumber", b."timestamp", b."createdBy",
    b.category, b."itemName", b.quantity, b."warehouseLocation", b."itemCode", b."leadTime",
    b.planned2, b.actual2, b."approvalStatus", b."approvedQty", b."vendorType", b.remarks, b.img,
    b."vendor1Name", b."vendor1Rate", b."vendor1Terms", b."vendor1DeliveryDate",
    b."vendor1WarrantyType", b."vendor1WarrantyFrom", b."vendor1WarrantyTo", b."vendor1Attachment",
    b."vendor2Name", b."vendor2Rate", b."vendor2Terms", b."vendor2DeliveryDate",
    b."vendor2WarrantyType", b."vendor2WarrantyFrom", b."vendor2WarrantyTo", b."vendor2Attachment",
    b."vendor3Name", b."vendor3Rate", b."vendor3Terms", b."vendor3DeliveryDate",
    b."vendor3WarrantyType", b."vendor3WarrantyFrom", b."vendor3WarrantyTo", b."vendor3Attachment",
    b.purchaser, b.indent_num_sort
  FROM base b
  WHERE b.status = p_tab
    AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR b.purchaser ILIKE p_access)
    AND (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNumber" ILIKE '%' || p_search || '%' OR
      b."itemName" ILIKE '%' || p_search || '%' OR
      b."vendor1Name" ILIKE '%' || p_search || '%' OR
      b."vendor2Name" ILIKE '%' || p_search || '%' OR
      b."vendor3Name" ILIKE '%' || p_search || '%' OR
      COALESCE(b."vendorType", '') ILIKE '%' || p_search || '%' OR
      b.po_number ILIKE '%' || p_search || '%'
    )
  ORDER BY
    CASE WHEN p_sort_desc THEN b.indent_num_sort END DESC NULLS LAST,
    CASE WHEN p_sort_desc THEN b."indentNumber" END DESC,
    CASE WHEN NOT p_sort_desc THEN b.indent_num_sort END ASC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN b."indentNumber" END ASC
  LIMIT p_limit OFFSET p_offset;
$$;

GRANT EXECUTE ON FUNCTION pfms_update_3_vendors_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_update_3_vendors_page(text, text, text, text, text, boolean, int, int) TO anon, authenticated;
