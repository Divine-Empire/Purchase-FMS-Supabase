-- Purchase Return stage: server-side pagination, search and location filter.
-- Replaces the GET in app/api/purchase-return/route.ts, which pulled every source + return
-- with nested joins and then ran one extra query per history row for its source context.
-- Pending = one row per SOURCE not yet returned (a return is matched by sourceId):
--   (a) Direct QC Reject: every pfms_material-testing row with rejectedReturnQty > 0 and plannedPurchaseReturns set
--   (b) Repair Failed:    every pfms_repair_process row with failedQty > 0 and plannedPurchaseReturns set
-- Pending rows of cancelled indents are hidden; history is always shown.

-- One return per source row (the POST maps 23505 to 409). Legacy rows have sourceId NULL.
CREATE UNIQUE INDEX IF NOT EXISTS "pfms_purchase-return_sourceId_key"
  ON "pfms_purchase-return" ("sourceId") WHERE "sourceId" IS NOT NULL;

CREATE OR REPLACE FUNCTION pfms_purchase_return_rows(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  id text,
  status text,
  source text,
  "sourceId" text,
  "indentNumber" text,
  "liftNo" text,
  "itemName" text,
  "warehouseLocation" text,
  vendor text,
  "invoiceNumber" text,
  "rejectedQty" double precision,
  remark text,
  "partName" text,
  "serialNumbers" text[],
  images text[],
  plan6 timestamp,
  actual6 timestamp,
  "returnedQty" double precision,
  "returnRate" double precision,
  "returnAmount" double precision,
  "returnReason" text,
  "returnStatus" text,
  "returnItemImage" text,
  "creditNoteImage" text,
  sort_ts timestamp
)
LANGUAGE sql STABLE AS $$
  WITH src AS (
    SELECT mt.id, 'Direct QC Reject'::text AS source, mt."liftNo", mt."rejectedReturnQty" AS qty,
           mt.remarks, mt."partName", mt."serialNumbers", mt.images, mt."plannedPurchaseReturns", mt."timestamp"
    FROM "pfms_material-testing" mt
    UNION ALL
    SELECT r.id, 'Repair Failed', r."liftNo", r."failedQty",
           r.remarks, NULL, NULL::text[], r.images, r."plannedPurchaseReturns", r."timestamp"
    FROM pfms_repair_process r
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
  combined AS (
    SELECT s.id, 'pending'::text AS status, s.source, s.id AS "sourceId", s."liftNo", s.qty AS "rejectedQty",
           s.remarks, s."partName", s."serialNumbers", s.images, s."plannedPurchaseReturns" AS plan6,
           NULL::timestamp AS actual6, NULL::double precision AS "returnedQty", NULL::double precision AS "returnRate",
           NULL::double precision AS "returnAmount", NULL::text AS "returnReason", NULL::text AS "returnStatus",
           NULL::text AS "returnItemImage", NULL::text AS "creditNoteImage", s."timestamp" AS sort_ts
    FROM src s
    WHERE s.qty > 0 AND s."plannedPurchaseReturns" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM "pfms_purchase-return" pr WHERE pr."sourceId" = s.id)
    UNION ALL
    SELECT pr.id, 'completed', COALESCE(pr.source, 'Direct QC Reject'), pr."sourceId", pr."liftNo", pr."returnedQty",
           ctx.remarks, ctx."partName", ctx."serialNumbers", ctx.images, ctx."plannedPurchaseReturns",
           pr."timestamp", pr."returnedQty", pr."returnRate", pr."returnAmount", pr."returnReason", pr."returnStatus",
           pr."returnItemImage", pr."creditNoteImage", pr."timestamp"
    FROM "pfms_purchase-return" pr
    -- Legacy returns (no sourceId) take the lift's latest source row of their type.
    LEFT JOIN LATERAL (
      SELECT * FROM src s
      WHERE CASE WHEN pr."sourceId" IS NOT NULL THEN s.id = pr."sourceId"
                 ELSE s."liftNo" = pr."liftNo" AND s.source = COALESCE(pr.source, 'Direct QC Reject') END
      ORDER BY s."timestamp" DESC NULLS LAST, s.id DESC
      LIMIT 1
    ) ctx ON true
  ),
  base AS (
    SELECT
      x.id, x.status, x.source, x."sourceId",
      COALESCE(g."indentNo", '') AS "indentNumber",
      x."liftNo",
      COALESCE(g."itemName", '-') AS "itemName",
      COALESCE(g."warehouseLocation", '') AS "warehouseLocation",
      COALESCE(n."selectedVendorName", '-') AS vendor,
      COALESCE(m."invoiceNumber", '-') AS "invoiceNumber",
      x."rejectedQty",
      COALESCE(NULLIF(x.remarks, ''), '-') AS remark,
      COALESCE(NULLIF(x."partName", ''), '-') AS "partName",
      COALESCE(x."serialNumbers", '{}') AS "serialNumbers",
      COALESCE(x.images, '{}') AS images,
      x.plan6, x.actual6, x."returnedQty", x."returnRate", x."returnAmount",
      COALESCE(x."returnReason", '-') AS "returnReason",
      COALESCE(x."returnStatus", '-') AS "returnStatus",
      x."returnItemImage", x."creditNoteImage", x.sort_ts
    FROM combined x
    INNER JOIN pfms_lift l ON l."liftNo" = x."liftNo"
    INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    LEFT JOIN mr_latest m ON m."liftNo" = x."liftNo"
    WHERE (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL'
       OR UPPER(TRIM(COALESCE(g.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
      AND NOT (x.status = 'pending' AND EXISTS (
        SELECT 1 FROM "pfms_order-cancellation" c WHERE c."indentNo" = g."indentNo"))
  )
  SELECT * FROM base b
  WHERE (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."liftNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b.vendor ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."invoiceNumber" ILIKE '%' || p_search || '%' ESCAPE '\'
    );
$$;

CREATE OR REPLACE FUNCTION pfms_purchase_return_counts(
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
  FROM pfms_purchase_return_rows(p_role, p_access, p_location, p_search);
$$;

CREATE OR REPLACE FUNCTION pfms_purchase_return_page(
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
    SELECT * FROM pfms_purchase_return_rows(p_role, p_access, p_location, p_search) x
    WHERE x.status = p_tab
    ORDER BY x.sort_ts DESC NULLS LAST, x.id DESC
    LIMIT p_limit OFFSET p_offset
  ) r;
$$;

-- Serials of a lift the POST may take out of stock: the lift's own serials that IMS has not
-- moved out yet (never synced, or IN_STOCK) — same rule as app/api/purchase-return/serials.
CREATE OR REPLACE FUNCTION pfms_purchase_return_returnable_serials(p_lift_no text)
RETURNS SETOF text
LANGUAGE sql STABLE AS $$
  SELECT s."serialNo" FROM "pfms_serial-number" s
  LEFT JOIN ims_serial_number i ON i."serialNo" = s."serialNo"
  WHERE s."liftNo" = p_lift_no AND (i.status IS NULL OR i.status = 'IN_STOCK');
$$;

GRANT EXECUTE ON FUNCTION pfms_purchase_return_rows(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_purchase_return_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_purchase_return_page(text, text, text, text, text, int, int) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_purchase_return_returnable_serials(text) TO anon, authenticated;
