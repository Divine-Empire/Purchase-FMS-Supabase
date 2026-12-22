-- Create Indent stage: adds true server-side pagination/search/filter, following the pattern
-- in sql-queries/STAGE_UI_PERFORMANCE_PATTERN.md (RPC, not a view — there was no pre-existing
-- view here, this stage's GET route previously fetched the whole pfms_indent_generation table
-- with no `.range()` at all).
--
-- Anti-join: "pending" = an indent with NO matching row in pfms_indent-approval; "completed" =
-- a matching approval row exists. Same shape as Serial Generation's liftNo/serial-number
-- anti-join (sql-queries/2026-12-19_serial-generation-view-to-rpc.sql).
--
-- Bug caught in the process: the old GET had no `.range()`, so PostgREST's default 1000-row cap
-- silently truncated it (ordered by timestamp desc) — the History tab was showing ~927 instead
-- of the real 2699 completed indents. Verified against raw table counts via psql before wiring
-- the route to it: pending_count=71 (matches the old UI's badge, since pending volume is small
-- enough to fit under the cap) and completed_count=2699 (previously undercounted).

CREATE OR REPLACE FUNCTION pfms_create_indent_page(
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
  db_id uuid,
  "indentNo" text,
  "createdBy" text,
  category text,
  "itemName" text,
  "warehouseLocation" text,
  "itemCode" text,
  "leadTime" integer,
  uom text,
  purchaser text,
  created_at timestamp,
  effective_quantity double precision,
  effective_status text,
  effective_remarks text,
  effective_attachment text,
  approval_timestamp timestamp,
  has_approval boolean,
  status text,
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
      g."warehouseLocation",
      g."itemCode",
      g."leadTime",
      g.uom,
      g.purchaser,
      g."timestamp" AS created_at,
      CASE WHEN a.id IS NOT NULL AND a."approvedQty" IS NOT NULL THEN a."approvedQty" ELSE g.quantity END AS effective_quantity,
      CASE WHEN a.id IS NOT NULL THEN COALESCE(NULLIF(a.status, ''), 'approved') ELSE 'pending' END AS effective_status,
      CASE WHEN a.id IS NOT NULL AND a.remarks IS NOT NULL AND a.remarks <> '' THEN a.remarks ELSE g.remarks END AS effective_remarks,
      CASE WHEN a.id IS NOT NULL AND a."imgOptional" IS NOT NULL AND a."imgOptional" <> '' THEN a."imgOptional" ELSE COALESCE(g.attachment, '') END AS effective_attachment,
      a."timestamp" AS approval_timestamp,
      (a.id IS NOT NULL) AS has_approval,
      CASE WHEN a.id IS NOT NULL THEN 'completed' ELSE 'pending' END AS status,
      NULLIF(regexp_replace(g."indentNo", '\D', '', 'g'), '')::bigint AS indent_num_sort
    FROM pfms_indent_generation g
    LEFT JOIN "pfms_indent-approval" a ON a."indentNo" = g."indentNo"
    WHERE NOT (g."indentNo" LIKE 'IN-DIR-%' OR g.category = 'Direct')
      AND NOT (
        a.id IS NULL
        AND EXISTS (SELECT 1 FROM "pfms_order-cancellation" oc WHERE oc."indentNo" = g."indentNo")
      )
  )
  SELECT b.db_id, b."indentNo", b."createdBy", b.category, b."itemName", b."warehouseLocation",
         b."itemCode", b."leadTime", b.uom, b.purchaser, b.created_at, b.effective_quantity,
         b.effective_status, b.effective_remarks, b.effective_attachment, b.approval_timestamp,
         b.has_approval, b.status, b.indent_num_sort
  FROM base b
  WHERE b.status = p_tab
    AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR b.purchaser ILIKE p_access)
    AND (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b.effective_quantity::text ILIKE '%' || p_search || '%' ESCAPE '\'
    )
  ORDER BY
    CASE WHEN p_sort_desc THEN b.indent_num_sort END DESC NULLS LAST,
    CASE WHEN p_sort_desc THEN b."indentNo" END DESC,
    CASE WHEN NOT p_sort_desc THEN b.indent_num_sort END ASC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN b."indentNo" END ASC
  LIMIT p_limit OFFSET p_offset;
$$;

CREATE OR REPLACE FUNCTION pfms_create_indent_counts(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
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
      CASE WHEN a.id IS NOT NULL AND a."approvedQty" IS NOT NULL THEN a."approvedQty" ELSE g.quantity END AS effective_quantity,
      CASE WHEN a.id IS NOT NULL THEN 'completed' ELSE 'pending' END AS status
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
        b.effective_quantity::text ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  )
  SELECT
    COUNT(*) FILTER (WHERE status = 'pending') AS pending_count,
    COUNT(*) FILTER (WHERE status = 'completed') AS completed_count
  FROM filtered;
$$;

GRANT EXECUTE ON FUNCTION pfms_create_indent_page(text, text, text, text, text, boolean, int, int) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_create_indent_counts(text, text, text, text) TO anon, authenticated;
