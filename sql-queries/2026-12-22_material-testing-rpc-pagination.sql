-- Material Testing stage (Stage 8): true server-side pagination, search, and filter.
-- Replaces app/api/material-testing/route.ts GET, which previously fetched all
-- material-testing rows (~96.5 kB history, client-only location filter on history)
-- and triggered two full /api/dropdowns loads (~3.92 MB) on mount.

CREATE OR REPLACE FUNCTION pfms_material_testing_counts(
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
  WITH mt_latest AS (
    SELECT DISTINCT ON ("liftNo") "liftNo", "pendingQty"
    FROM "pfms_material-testing"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  mr_latest AS (
    SELECT DISTINCT ON ("liftNo") "liftNo", "receivedQty", "invoiceNumber"
    FROM "pfms_material-received"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  neg_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "selectedVendorName"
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
    SELECT (COALESCE(t."pendingQty", m."receivedQty", 0) <= 0) AS is_completed
    FROM mt_latest t
    JOIN pfms_lift l ON l."liftNo" = t."liftNo"
    JOIN pfms_indent_generation i ON i."indentNo" = l."indentNo"
    LEFT JOIN mr_latest m ON m."liftNo" = l."liftNo"
    LEFT JOIN neg_latest n ON n."indentNo" = i."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = i."indentNo"
    WHERE NOT (COALESCE(t."pendingQty", m."receivedQty", 0) > 0 AND i."indentNo" IN (SELECT "indentNo" FROM cancelled))
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(i.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
      AND (p_location IS NULL OR p_location = 'All' OR i."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        i."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        l."liftNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(i."itemName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(n."selectedVendorName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(p."poNumber", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(m."invoiceNumber", '') ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  )
  SELECT
    COUNT(*) FILTER (WHERE NOT is_completed) AS pending_count,
    COUNT(*) FILTER (WHERE is_completed) AS history_count
  FROM filtered;
$$;

CREATE OR REPLACE FUNCTION pfms_material_testing_page(
  p_tab text,
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL,
  p_limit int DEFAULT 25,
  p_offset int DEFAULT 0
)
RETURNS TABLE (
  id text,
  status text,
  "indentNumber" text,
  "liftNo" text,
  category text,
  "itemName" text,
  "receivedQty" double precision,
  warehouse text,
  "vendorName" text,
  "poNumber" text,
  "invoiceNumber" text,
  "invoiceDate" timestamp,
  "basicValue" double precision,
  "totalWithTax" double precision,
  plan7 timestamp,
  actual7 timestamp,
  "qcDate" timestamp,
  "qcBy" text,
  "approvedQty" double precision,
  "rejectedQty" double precision,
  "rejectedRepairQty" double precision,
  "rejectedReturnQty" double precision,
  "pendingQty" double precision,
  "damageQty" double precision,
  "damageReason" text,
  "damageImage" text,
  "workingCondition" text,
  checklist text[],
  "serialNumbers" text[],
  images text[],
  "rejectType" text,
  "partName" text,
  remarks text,
  purchaser text
)
LANGUAGE sql STABLE AS $$
  WITH mt_latest AS (
    SELECT DISTINCT ON ("liftNo") *
    FROM "pfms_material-testing"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  mr_latest AS (
    SELECT DISTINCT ON ("liftNo") *
    FROM "pfms_material-received"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  neg_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "selectedVendorName"
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  po_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "poNumber", "basicValue", "totalWithTax"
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
      l."liftNo" AS id,
      CASE WHEN COALESCE(t."pendingQty", m."receivedQty", 0) > 0 THEN 'pending' ELSE 'completed' END AS status,
      COALESCE(i."indentNo", '') AS "indentNumber",
      l."liftNo",
      COALESCE(i.category, '-') AS category,
      COALESCE(i."itemName", '-') AS "itemName",
      COALESCE(m."receivedQty", 0) AS "receivedQty",
      COALESCE(i."warehouseLocation", '-') AS warehouse,
      COALESCE(n."selectedVendorName", '-') AS "vendorName",
      COALESCE(p."poNumber", '-') AS "poNumber",
      COALESCE(m."invoiceNumber", '-') AS "invoiceNumber",
      m."invoiceDate",
      p."basicValue",
      p."totalWithTax",
      m."plannedMaterialTesting" AS plan7,
      COALESCE(t."qcDate", t."timestamp") AS actual7,
      t."qcDate",
      COALESCE(t."qcBy", '') AS "qcBy",
      COALESCE(t."approvedQty", 0) AS "approvedQty",
      COALESCE(t."rejectedQty", 0) AS "rejectedQty",
      COALESCE(t."rejectedRepairQty", 0) AS "rejectedRepairQty",
      COALESCE(t."rejectedReturnQty", 0) AS "rejectedReturnQty",
      COALESCE(t."pendingQty", m."receivedQty", 0) AS "pendingQty",
      COALESCE(m."damagedQty", 0) AS "damageQty",
      COALESCE(m."damageReason", '-') AS "damageReason",
      COALESCE(m."damageImage", '') AS "damageImage",
      COALESCE(t."workingCondition", '') AS "workingCondition",
      COALESCE(t.checklist, ARRAY[]::text[]) AS checklist,
      COALESCE(t."serialNumbers", ARRAY[]::text[]) AS "serialNumbers",
      COALESCE(t.images, ARRAY[]::text[]) AS images,
      COALESCE(t."rejectType", '') AS "rejectType",
      COALESCE(t."partName", '') AS "partName",
      COALESCE(t.remarks, '') AS remarks,
      i.purchaser,
      COALESCE(i."warehouseLocation", '') AS warehouse_raw
    FROM mt_latest t
    JOIN pfms_lift l ON l."liftNo" = t."liftNo"
    JOIN pfms_indent_generation i ON i."indentNo" = l."indentNo"
    LEFT JOIN mr_latest m ON m."liftNo" = l."liftNo"
    LEFT JOIN neg_latest n ON n."indentNo" = i."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = i."indentNo"
    WHERE NOT (COALESCE(t."pendingQty", m."receivedQty", 0) > 0 AND i."indentNo" IN (SELECT "indentNo" FROM cancelled))
  )
  SELECT
    b.id, b.status, b."indentNumber", b."liftNo", b.category, b."itemName",
    b."receivedQty", b.warehouse, b."vendorName", b."poNumber", b."invoiceNumber",
    b."invoiceDate", b."basicValue", b."totalWithTax", b.plan7, b.actual7,
    b."qcDate", b."qcBy", b."approvedQty", b."rejectedQty",
    b."rejectedRepairQty", b."rejectedReturnQty", b."pendingQty",
    b."damageQty", b."damageReason", b."damageImage", b."workingCondition",
    b.checklist, b."serialNumbers", b.images, b."rejectType", b."partName",
    b.remarks, b.purchaser
  FROM base b
  WHERE b.status = p_tab
    AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR UPPER(TRIM(COALESCE(b.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
    AND (p_location IS NULL OR p_location = 'All' OR b.warehouse_raw = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."liftNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."vendorName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."poNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."invoiceNumber" ILIKE '%' || p_search || '%' ESCAPE '\'
    )
  ORDER BY
    CASE WHEN p_tab = 'pending' THEN b.plan7 END ASC NULLS LAST,
    CASE WHEN p_tab = 'completed' THEN b.actual7 END DESC NULLS LAST,
    b."liftNo" ASC
  LIMIT p_limit OFFSET p_offset;
$$;

GRANT EXECUTE ON FUNCTION pfms_material_testing_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_material_testing_page(text, text, text, text, text, int, int) TO anon, authenticated;
