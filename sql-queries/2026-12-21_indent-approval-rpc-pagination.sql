-- Indent Approval stage: true server-side pagination/search/filter, following the pattern in
-- sql-queries/STAGE_UI_PERFORMANCE_PATTERN.md (RPC, mirrors Create Indent's
-- 2026-12-21_create-indent-rpc-pagination.sql — same anti-join, same table pair, read from the
-- other side). Replaces app/api/indent-approval/route.ts GET, which currently paginates through
-- the ENTIRE pfms_indent_generation table (1000-row pages, no limit) on every request, joins in
-- JS, and returns everything to the client for in-memory filter/sort/search.
--
-- Anti-join: "pending" = indent with NO matching row in "pfms_indent-approval"; "completed" = a
-- matching approval row exists (same as Create Indent). History's own status filter
-- (approved/rejected/all) applies only within "completed".

CREATE OR REPLACE FUNCTION pfms_indent_approval_page(
  p_tab text,
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_status text DEFAULT 'all',
  p_search text DEFAULT NULL,
  p_sort_desc boolean DEFAULT false,
  p_limit int DEFAULT 25,
  p_offset int DEFAULT 0
)
RETURNS TABLE (
  db_id uuid,
  "indentNo" text,
  "createdBy" text,
  category text,
  "itemName" text,
  quantity double precision,
  "warehouseLocation" text,
  "itemCode" text,
  "leadTime" integer,
  purchaser text,
  "plannedDate" timestamp,
  "actualDate" timestamp,
  "approvedQty" double precision,
  "vendorType" text,
  remarks text,
  attachment text,
  status text,
  has_approval boolean,
  indent_num_sort bigint
)
LANGUAGE sql STABLE AS $$
  WITH base AS (
    SELECT
      g.id AS db_id,
      g."indentNo",
      g."createdBy",
      g.category,
      g."itemName",
      g.quantity,
      g."warehouseLocation",
      g."itemCode",
      g."leadTime",
      g.purchaser,
      g."plannedIndentApproval" AS "plannedDate",
      a."timestamp" AS "actualDate",
      a."approvedQty",
      a."vendorType",
      a.remarks,
      a."imgOptional" AS attachment,
      CASE WHEN a.id IS NOT NULL THEN COALESCE(NULLIF(a.status, ''), 'approved') ELSE 'pending' END AS status,
      (a.id IS NOT NULL) AS has_approval,
      NULLIF(regexp_replace(g."indentNo", '\D', '', 'g'), '')::bigint AS indent_num_sort
    FROM pfms_indent_generation g
    LEFT JOIN "pfms_indent-approval" a ON a."indentNo" = g."indentNo"
    WHERE NOT (g."indentNo" LIKE 'IN-DIR-%' OR g.category = 'Direct')
      AND NOT (
        a.id IS NULL
        AND EXISTS (SELECT 1 FROM "pfms_order-cancellation" oc WHERE oc."indentNo" = g."indentNo")
      )
  )
  SELECT b.db_id, b."indentNo", b."createdBy", b.category, b."itemName", b.quantity,
         b."warehouseLocation", b."itemCode", b."leadTime", b.purchaser, b."plannedDate",
         b."actualDate", b."approvedQty", b."vendorType", b.remarks, b.attachment, b.status,
         b.has_approval, b.indent_num_sort
  FROM base b
  WHERE (b.has_approval = (p_tab = 'completed'))
    AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR b.purchaser ILIKE p_access)
    AND (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
    AND (p_tab <> 'completed' OR p_status IS NULL OR p_status = 'all' OR LOWER(b.status) = p_status)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b.quantity::text ILIKE '%' || p_search || '%' ESCAPE '\'
    )
  ORDER BY
    CASE WHEN p_sort_desc THEN b.indent_num_sort END DESC NULLS LAST,
    CASE WHEN p_sort_desc THEN b."indentNo" END DESC,
    CASE WHEN NOT p_sort_desc THEN b.indent_num_sort END ASC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN b."indentNo" END ASC
  LIMIT p_limit OFFSET p_offset;
$$;

CREATE OR REPLACE FUNCTION pfms_indent_approval_counts(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_status text DEFAULT 'all',
  p_search text DEFAULT NULL
)
RETURNS TABLE (pending_count bigint, completed_count bigint)
LANGUAGE sql STABLE AS $$
  WITH base AS (
    SELECT
      g.purchaser,
      g."warehouseLocation",
      g."indentNo",
      g."itemName",
      g.quantity,
      CASE WHEN a.id IS NOT NULL THEN COALESCE(NULLIF(a.status, ''), 'approved') ELSE 'pending' END AS status,
      (a.id IS NOT NULL) AS has_approval
    FROM pfms_indent_generation g
    LEFT JOIN "pfms_indent-approval" a ON a."indentNo" = g."indentNo"
    WHERE NOT (g."indentNo" LIKE 'IN-DIR-%' OR g.category = 'Direct')
      AND NOT (
        a.id IS NULL
        AND EXISTS (SELECT 1 FROM "pfms_order-cancellation" oc WHERE oc."indentNo" = g."indentNo")
      )
  ),
  filtered AS (
    SELECT * FROM base b
    WHERE (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR b.purchaser ILIKE p_access)
      AND (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        b."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        b."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        b.quantity::text ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  )
  SELECT
    COUNT(*) FILTER (WHERE NOT has_approval) AS pending_count,
    COUNT(*) FILTER (WHERE has_approval AND (p_status IS NULL OR p_status = 'all' OR LOWER(status) = p_status)) AS completed_count
  FROM filtered;
$$;

GRANT EXECUTE ON FUNCTION pfms_indent_approval_page(text, text, text, text, text, text, boolean, int, int) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_indent_approval_counts(text, text, text, text, text) TO anon, authenticated;
