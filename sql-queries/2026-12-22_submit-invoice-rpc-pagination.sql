-- Submit Invoice (HO) + Submit Invoice stages: server-side pagination, search and location filter.
-- Replaces the GETs in app/api/submit-invoice-ho/route.ts and app/api/submit-invoice/route.ts,
-- which pulled every lift (1000-row loop, nested joins) and split pending/history in JS.
-- Pending rules mirror submit_invoice_ho / submit_invoice in 2026-12-18_sidebar-stage-counts-rpc.sql.
-- liftNo is UNIQUE on tally-entry, submit-invoice-ho, submit-invoice and material-received (checked live).

-- Sidebar fix: NOT IN over a NULL indentNo would zero every count using cancelled_broad.
-- Applied live by patching the live definition of pfms_sidebar_stage_counts:
--   cancelled_broad AS (SELECT DISTINCT "indentNo" FROM "pfms_order-cancellation" WHERE "indentNo" IS NOT NULL)

-- ───────────────────────────── Submit Invoice (HO) ─────────────────────────────
CREATE OR REPLACE FUNCTION pfms_submit_invoice_ho_rows(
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
  quantity double precision,
  "poNumber" text,
  "billAttachment" text,
  "invoiceNumber" text,
  "invoiceDate" timestamp,
  "planDate" timestamp,
  "actualDate" timestamp,
  "hardcopySubmitted" text,
  "submissionDate" timestamp,
  warehouse text,
  "basicValue" double precision,
  "totalWithTax" double precision,
  "vendorName" text,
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
    SELECT DISTINCT ON ("indentNo") "indentNo", "poNumber", "basicValue", "totalWithTax"
    FROM "pfms_po-entry"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  base AS (
    SELECT
      l."liftNo" AS id,
      CASE WHEN sih."liftNo" IS NOT NULL THEN 'completed' ELSE 'pending' END AS status,
      COALESCE(g."indentNo", '') AS "indentNumber",
      COALESCE(l."liftNo", '') AS "liftNo",
      COALESCE(g.category, '-') AS category,
      COALESCE(g."itemName", '-') AS "itemName",
      m."receivedQty" AS quantity,
      COALESCE(p."poNumber", '-') AS "poNumber",
      COALESCE(NULLIF(m."billAttachment", ''), l."biltyCopy", '') AS "billAttachment",
      COALESCE(m."invoiceNumber", '-') AS "invoiceNumber",
      m."invoiceDate",
      te."plannedInvoiceHO" AS "planDate",
      sih."timestamp" AS "actualDate",
      COALESCE(sih."hardcopySubmitted", '') AS "hardcopySubmitted",
      sih."submissionDate",
      COALESCE(g."warehouseLocation", '-') AS warehouse,
      p."basicValue",
      p."totalWithTax",
      COALESCE(n."selectedVendorName", '-') AS "vendorName",
      COALESCE(sih."timestamp", te."timestamp") AS sort_ts
    FROM "pfms_tally-entry" te
    INNER JOIN pfms_lift l ON l."liftNo" = te."liftNo"
    INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
    LEFT JOIN "pfms_submit-invoice-ho" sih ON sih."liftNo" = l."liftNo"
    LEFT JOIN "pfms_material-received" m ON m."liftNo" = l."liftNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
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
      b."poNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."invoiceNumber" ILIKE '%' || p_search || '%' ESCAPE '\'
    );
$$;

CREATE OR REPLACE FUNCTION pfms_submit_invoice_ho_counts(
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
  FROM pfms_submit_invoice_ho_rows(p_role, p_access, p_location, p_search);
$$;

CREATE OR REPLACE FUNCTION pfms_submit_invoice_ho_page(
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
    SELECT * FROM pfms_submit_invoice_ho_rows(p_role, p_access, p_location, p_search) x
    WHERE x.status = p_tab
    ORDER BY x.sort_ts DESC NULLS LAST, x.id DESC
    LIMIT p_limit OFFSET p_offset
  ) r;
$$;

-- ───────────────────────────── Submit Invoice ─────────────────────────────
CREATE OR REPLACE FUNCTION pfms_submit_invoice_rows(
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
  quantity double precision,
  "poNumber" text,
  "billAttachment" text,
  "invoiceNumber" text,
  "invoiceDate" timestamp,
  plan9 timestamp,
  actual9 timestamp,
  "handoverBy" text,
  "invoiceSubmissionDate" timestamp,
  warehouse text,
  "basicValue" double precision,
  "totalWithTax" double precision,
  "vendorName" text,
  "tallyDate" timestamp,
  "tallyRemarks" text,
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
    SELECT DISTINCT ON ("indentNo") "indentNo", "poNumber", "basicValue", "totalWithTax"
    FROM "pfms_po-entry"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  base AS (
    SELECT
      l."liftNo" AS id,
      CASE WHEN si."liftNo" IS NOT NULL THEN 'completed' ELSE 'pending' END AS status,
      COALESCE(g."indentNo", '') AS "indentNumber",
      COALESCE(l."liftNo", '') AS "liftNo",
      COALESCE(g.category, '-') AS category,
      COALESCE(g."itemName", '-') AS "itemName",
      m."receivedQty" AS quantity,
      COALESCE(p."poNumber", '-') AS "poNumber",
      COALESCE(NULLIF(m."billAttachment", ''), l."biltyCopy", '') AS "billAttachment",
      COALESCE(m."invoiceNumber", '-') AS "invoiceNumber",
      m."invoiceDate",
      sih."plannedInvoice" AS plan9,
      si."timestamp" AS actual9,
      COALESCE(si."handoverBy", '') AS "handoverBy",
      si."invoiceSubmissionDate",
      COALESCE(g."warehouseLocation", '-') AS warehouse,
      p."basicValue",
      p."totalWithTax",
      COALESCE(n."selectedVendorName", '-') AS "vendorName",
      COALESCE(te."doneDate", te."timestamp") AS "tallyDate",
      COALESCE(NULLIF(te.remarks, ''), '-') AS "tallyRemarks",
      COALESCE(si."timestamp", sih."timestamp") AS sort_ts
    FROM "pfms_submit-invoice-ho" sih
    INNER JOIN pfms_lift l ON l."liftNo" = sih."liftNo"
    INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
    LEFT JOIN "pfms_submit-invoice" si ON si."liftNo" = l."liftNo"
    LEFT JOIN "pfms_tally-entry" te ON te."liftNo" = l."liftNo"
    LEFT JOIN "pfms_material-received" m ON m."liftNo" = l."liftNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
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
      b."poNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."invoiceNumber" ILIKE '%' || p_search || '%' ESCAPE '\'
    );
$$;

CREATE OR REPLACE FUNCTION pfms_submit_invoice_counts(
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
  FROM pfms_submit_invoice_rows(p_role, p_access, p_location, p_search);
$$;

CREATE OR REPLACE FUNCTION pfms_submit_invoice_page(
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
    SELECT * FROM pfms_submit_invoice_rows(p_role, p_access, p_location, p_search) x
    WHERE x.status = p_tab
    ORDER BY x.sort_ts DESC NULLS LAST, x.id DESC
    LIMIT p_limit OFFSET p_offset
  ) r;
$$;

GRANT EXECUTE ON FUNCTION pfms_submit_invoice_ho_rows(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_submit_invoice_ho_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_submit_invoice_ho_page(text, text, text, text, text, int, int) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_submit_invoice_rows(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_submit_invoice_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_submit_invoice_page(text, text, text, text, text, int, int) TO anon, authenticated;
