-- Transporter Follow-Up stage (Stage 6.1): true server-side pagination, search, and filter.
-- Replaces app/api/transporter-follow-up/route.ts GET, which previously fetched ALL ~1,900
-- rows (~1.48 MB) on every cold load even when Pending only has a handful of active rows.

CREATE OR REPLACE FUNCTION pfms_transporter_follow_up_counts(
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
  WITH cancelled_indents AS (
    SELECT DISTINCT "indentNo"
    FROM "pfms_order-cancellation"
    WHERE "liftNo" IS NULL OR "liftNo" = ''
  ),
  cancelled_lifts AS (
    SELECT DISTINCT "liftNo"
    FROM "pfms_order-cancellation"
    WHERE "liftNo" IS NOT NULL AND "liftNo" <> ''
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
  filtered AS (
    SELECT
      (LOWER(COALESCE(t.status, '')) = 'received') AS is_history
    FROM "pfms_transporter-follow-up" t
    INNER JOIN pfms_lift l ON l."liftNo" = t."liftNo"
    INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    WHERE NOT (
      LOWER(COALESCE(t.status, '')) <> 'received'
      AND (
        t."liftNo" IN (SELECT "liftNo" FROM cancelled_lifts)
        OR l."indentNo" IN (SELECT "indentNo" FROM cancelled_indents)
      )
    )
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR g.purchaser ILIKE p_access)
      AND (p_location IS NULL OR p_location = 'All' OR g."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        g."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        g."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(n."selectedVendorName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(l."transporterName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(p."poNumber", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(t."liftNo", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(l."lrNo", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(l."biltyCopy", '') ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  )
  SELECT
    COUNT(*) FILTER (WHERE NOT is_history) AS pending_count,
    COUNT(*) FILTER (WHERE is_history) AS history_count
  FROM filtered;
$$;

CREATE OR REPLACE FUNCTION pfms_transporter_follow_up_page(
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
  status text,
  "indentNumber" text,
  "liftNo" text,
  "vendorName" text,
  "poNumber" text,
  "itemName" text,
  "liftingQty" double precision,
  "transporterName" text,
  "vehicleNo" text,
  "contactNo" text,
  "freightAmt" double precision,
  "plannedDate" timestamp,
  "expectedDeliveryDate" timestamp,
  "lastFollowUpDate" timestamp,
  "nextFollowUpDate" timestamp,
  "actualDate" timestamp,
  remarks text,
  "totalFollowUps" integer,
  "lrNo" text,
  "lrCopy" text,
  purchaser text,
  "warehouseLocation" text,
  indent_num_sort bigint
)
LANGUAGE sql STABLE AS $$
  WITH cancelled_indents AS (
    SELECT DISTINCT "indentNo"
    FROM "pfms_order-cancellation"
    WHERE "liftNo" IS NULL OR "liftNo" = ''
  ),
  cancelled_lifts AS (
    SELECT DISTINCT "liftNo"
    FROM "pfms_order-cancellation"
    WHERE "liftNo" IS NOT NULL AND "liftNo" <> ''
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
  base AS (
    SELECT
      t.id,
      CASE WHEN LOWER(COALESCE(t.status, '')) = 'received' THEN 'history' ELSE 'pending' END AS status,
      g."indentNo" AS "indentNumber",
      COALESCE(t."liftNo", '') AS "liftNo",
      COALESCE(n."selectedVendorName", '-') AS "vendorName",
      COALESCE(p."poNumber", '-') AS "poNumber",
      COALESCE(g."itemName", '') AS "itemName",
      COALESCE(l."liftingQty", 0) AS "liftingQty",
      COALESCE(l."transporterName", '') AS "transporterName",
      COALESCE(l."vehicleNo", '') AS "vehicleNo",
      COALESCE(l."contactNo", '') AS "contactNo",
      l."freightAmount" AS "freightAmt",
      l."plannedTransporterFlwUp" AS "plannedDate",
      t."expectedDeliveryDate",
      t."lastFollowUpDate",
      t."nextFollowUpDate",
      CASE WHEN LOWER(COALESCE(t.status, '')) = 'received' THEN t."lastFollowUpDate" ELSE NULL END AS "actualDate",
      COALESCE(t.remarks, '') AS remarks,
      COALESCE(t."totalFollowUps", 0) AS "totalFollowUps",
      COALESCE(l."lrNo", '') AS "lrNo",
      COALESCE(l."biltyCopy", '') AS "lrCopy",
      g.purchaser,
      COALESCE(g."warehouseLocation", '') AS "warehouseLocation",
      NULLIF(regexp_replace(g."indentNo", '\D', '', 'g'), '')::bigint AS indent_num_sort
    FROM "pfms_transporter-follow-up" t
    INNER JOIN pfms_lift l ON l."liftNo" = t."liftNo"
    INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    WHERE NOT (
      LOWER(COALESCE(t.status, '')) <> 'received'
      AND (
        t."liftNo" IN (SELECT "liftNo" FROM cancelled_lifts)
        OR l."indentNo" IN (SELECT "indentNo" FROM cancelled_indents)
      )
    )
  )
  SELECT * FROM base b
  WHERE b.status = p_tab
    AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR b.purchaser ILIKE p_access)
    AND (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."vendorName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."transporterName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."poNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."liftNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."lrNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."lrCopy" ILIKE '%' || p_search || '%' ESCAPE '\'
    )
  ORDER BY
    CASE WHEN p_sort_desc THEN b.indent_num_sort END DESC NULLS LAST,
    CASE WHEN p_sort_desc THEN b."indentNumber" END DESC,
    CASE WHEN NOT p_sort_desc THEN b.indent_num_sort END ASC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN b."indentNumber" END ASC,
    b."liftNo" DESC
  LIMIT p_limit OFFSET p_offset;
$$;

GRANT EXECUTE ON FUNCTION pfms_transporter_follow_up_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_transporter_follow_up_page(text, text, text, text, text, boolean, int, int) TO anon, authenticated;
