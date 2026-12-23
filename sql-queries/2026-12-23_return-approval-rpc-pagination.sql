-- Return Approval stage: server-side pagination, search and location filter.
-- Replaces the GET in app/api/return-approval/route.ts, which pulled every purchase-return and
-- return-approval row (nested joins, negotiation/material-received picked with [0]) and
-- filtered purchaser/location/search in the browser.
-- One row per purchase-return (id = return id). An approval belongs to its return via
-- "pfms_return-approval"."returnId" (unique where not null); legacy liftNo-only matching dropped
-- (0 approvals with NULL returnId when this was written).

CREATE OR REPLACE FUNCTION pfms_return_approval_rows(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  id text,
  status text,
  "indentNumber" text,
  "liftNo" text,
  category text,
  "itemName" text,
  warehouse text,
  "vendorName" text,
  "invoiceNumber" text,
  "returnQty" double precision,
  "returnStatus" text,
  "returnReason" text,
  "plannedDate" timestamp,
  "actualDate" timestamp,
  "dnNumber" text,
  remarks text,
  "returnImage" text,
  sort_ts timestamp
)
LANGUAGE sql STABLE AS $$
  WITH cancelled AS (
    SELECT DISTINCT "indentNo" FROM "pfms_order-cancellation" WHERE "indentNo" IS NOT NULL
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
  base AS (
    SELECT
      pr.id,
      CASE WHEN ra.id IS NOT NULL THEN 'completed' ELSE 'pending' END AS status,
      COALESCE(g."indentNo", '') AS "indentNumber",
      COALESCE(l."liftNo", '') AS "liftNo",
      COALESCE(g.category, '-') AS category,
      COALESCE(g."itemName", '-') AS "itemName",
      COALESCE(g."warehouseLocation", '-') AS warehouse,
      COALESCE(n."selectedVendorName", '-') AS "vendorName",
      COALESCE(m."invoiceNumber", '-') AS "invoiceNumber",
      pr."returnedQty" AS "returnQty",
      pr."returnStatus",
      pr."returnReason",
      pr."plannedReturnApproval" AS "plannedDate",
      ra."approvalDate" AS "actualDate",
      COALESCE(ra."dnNumber", '') AS "dnNumber",
      ra.remarks,
      ra."returnImage",
      COALESCE(ra."timestamp", pr."timestamp") AS sort_ts
    FROM "pfms_purchase-return" pr
    INNER JOIN pfms_lift l ON l."liftNo" = pr."liftNo"
    INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
    LEFT JOIN "pfms_return-approval" ra ON ra."returnId" = pr.id
    LEFT JOIN mr_latest m ON m."liftNo" = l."liftNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    WHERE UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL'
       OR UPPER(TRIM(COALESCE(g.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, '')))
  )
  SELECT * FROM base b
  WHERE NOT (b.status = 'pending' AND b."indentNumber" IN (SELECT "indentNo" FROM cancelled))
    AND (p_location IS NULL OR p_location = 'All' OR b.warehouse = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."liftNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."vendorName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."invoiceNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."dnNumber" ILIKE '%' || p_search || '%' ESCAPE '\'
    );
$$;

CREATE OR REPLACE FUNCTION pfms_return_approval_counts(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL
)
RETURNS TABLE (pending_count bigint, history_count bigint)
LANGUAGE sql STABLE AS $$
  SELECT
    COUNT(*) FILTER (WHERE status = 'pending'),
    COUNT(*) FILTER (WHERE status = 'completed')
  FROM pfms_return_approval_rows(p_role, p_access, p_location, p_search);
$$;

CREATE OR REPLACE FUNCTION pfms_return_approval_page(
  p_tab text,
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL,
  p_limit int DEFAULT 25,
  p_offset int DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(r) - 'sort_ts' ORDER BY r.sort_ts DESC NULLS LAST, r.id DESC), '[]'::jsonb)
  FROM (
    SELECT * FROM pfms_return_approval_rows(p_role, p_access, p_location, p_search) x
    WHERE x.status = p_tab
    ORDER BY x.sort_ts DESC NULLS LAST, x.id DESC
    LIMIT p_limit OFFSET p_offset
  ) r;
$$;

GRANT EXECUTE ON FUNCTION pfms_return_approval_rows(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_return_approval_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_return_approval_page(text, text, text, text, text, int, int) TO anon, authenticated;
