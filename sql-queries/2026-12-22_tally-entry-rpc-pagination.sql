-- Receipt in Tally stage (Stage 9): server-side pagination, search and location filter.
-- Replaces app/api/tally-entry/route.ts GET, which pulled every pfms_material-received row
-- (nested lift/indent/negotiation/po/tally joins, 1000-row loop) and split it in JS.
-- Pending rule mirrors receipt_in_tally in 2026-12-18_sidebar-stage-counts-rpc.sql.

CREATE OR REPLACE FUNCTION pfms_tally_entry_rows(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  id text,
  status text,
  "indentNumber" text,
  "liftNumber" text,
  "vendorName" text,
  "poNumber" text,
  "itemName" text,
  "indentQty" double precision,
  "invoiceType" text,
  "invoiceDate" timestamp,
  "invoiceNumber" text,
  "receivedQty" double precision,
  "readyQty" double precision,
  "receivedItemImage" text,
  "qcRequirement" text,
  "billAttachment" text,
  plan8 timestamp,
  actual8 timestamp,
  "doneBy" text,
  "doneDate" timestamp,
  remarks text,
  "checkedStatus" text,
  "checkedByAcc" text,
  "createdBy" text,
  category text,
  warehouse text,
  "basicValue" double precision,
  "totalWithTax" double precision,
  "poCopy" text,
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
  po_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "poNumber", "poCopy", "basicValue", "totalWithTax"
    FROM "pfms_po-entry"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  tally_latest AS (
    SELECT DISTINCT ON ("liftNo") "liftNo", "timestamp", "doneBy", "doneDate", remarks, "checkedStatus", "checkedByAcc"
    FROM "pfms_tally-entry"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  base AS (
    SELECT
      l."liftNo" AS id,
      CASE WHEN te."liftNo" IS NOT NULL THEN 'completed' ELSE 'pending' END AS status,
      COALESCE(g."indentNo", '') AS "indentNumber",
      COALESCE(l."liftNo", '') AS "liftNumber",
      COALESCE(n."selectedVendorName", '-') AS "vendorName",
      COALESCE(p."poNumber", '-') AS "poNumber",
      COALESCE(g."itemName", '') AS "itemName",
      g.quantity AS "indentQty",
      COALESCE(m."invoiceType", '-') AS "invoiceType",
      m."invoiceDate",
      COALESCE(m."invoiceNumber", '-') AS "invoiceNumber",
      m."receivedQty",
      CASE
        WHEN LOWER(COALESCE(m."qcRequired", '')) = 'yes' THEN COALESCE(qr."passedQty", 0) + COALESCE(qr."repairedQty", 0)
        ELSE COALESCE(m."receivedQty", 0)
      END AS "readyQty",
      COALESCE(m."receivedItemImage", '') AS "receivedItemImage",
      COALESCE(m."qcRequired", '-') AS "qcRequirement",
      COALESCE(NULLIF(m."billAttachment", ''), l."biltyCopy", '') AS "billAttachment",
      m."plannedTallyEntry" AS plan8,
      te."timestamp" AS actual8,
      COALESCE(te."doneBy", '-') AS "doneBy",
      te."doneDate",
      COALESCE(te.remarks, '') AS remarks,
      COALESCE(te."checkedStatus", '') AS "checkedStatus",
      COALESCE(te."checkedByAcc", '') AS "checkedByAcc",
      COALESCE(g."createdBy", '-') AS "createdBy",
      COALESCE(g.category, '-') AS category,
      COALESCE(g."warehouseLocation", '-') AS warehouse,
      p."basicValue",
      p."totalWithTax",
      COALESCE(p."poCopy", '') AS "poCopy",
      m."timestamp" AS sort_ts
    FROM "pfms_material-received" m
    INNER JOIN pfms_lift l ON l."liftNo" = m."liftNo"
    INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
    LEFT JOIN pfms_lift_qc_resolution qr ON qr."liftNo" = l."liftNo"
    LEFT JOIN tally_latest te ON te."liftNo" = l."liftNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    WHERE m."plannedTallyEntry" IS NOT NULL
      -- QC=Yes lifts stay out of this stage until Material Testing / Repair fully release them.
      AND (
        LOWER(COALESCE(m."qcRequired", '')) <> 'yes'
        OR (qr."isFullyResolved" = true AND qr."releasedAt" IS NOT NULL)
      )
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL'
           OR UPPER(TRIM(COALESCE(g.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
  )
  SELECT * FROM base b
  WHERE NOT (b.status = 'pending' AND b."indentNumber" IN (SELECT "indentNo" FROM cancelled))
    AND (p_location IS NULL OR p_location = 'All' OR b.warehouse = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."liftNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."vendorName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."poNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."invoiceNumber" ILIKE '%' || p_search || '%' ESCAPE '\'
    );
$$;

CREATE OR REPLACE FUNCTION pfms_tally_entry_counts(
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
  FROM pfms_tally_entry_rows(p_role, p_access, p_location, p_search);
$$;

-- Returns the page as a jsonb array (keys = column names above) to avoid repeating the column list.
CREATE OR REPLACE FUNCTION pfms_tally_entry_page(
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
    SELECT * FROM pfms_tally_entry_rows(p_role, p_access, p_location, p_search) x
    WHERE x.status = p_tab
    ORDER BY x.sort_ts DESC NULLS LAST, x.id DESC
    LIMIT p_limit OFFSET p_offset
  ) r;
$$;

GRANT EXECUTE ON FUNCTION pfms_tally_entry_rows(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_tally_entry_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_tally_entry_page(text, text, text, text, text, int, int) TO anon, authenticated;
