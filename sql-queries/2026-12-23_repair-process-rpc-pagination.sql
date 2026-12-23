-- Repair Process stage: server-side pagination/search/location + one transactional submit.
-- Replaces app/api/repair-process/route.ts GET (whole-table loads, browser-side filtering) and
-- the POST's read-modify-write across pfms_repair_process + pfms_lift_qc_resolution.
-- Pending = ledger repairPendingQty > 0. Cancelled lifts (indent-wide rows with liftNo NULL, or
-- lift-level rows) are hidden from both tabs. pfms_material-testing.liftNo is not unique, so the
-- latest row per lift is used (same as material_testing_latest in the sidebar RPC).

-- Table was empty when applied; material-testing already checks-then-inserts one row per lift.
CREATE UNIQUE INDEX IF NOT EXISTS "pfms_repair_process_liftNo_key" ON pfms_repair_process ("liftNo");

CREATE OR REPLACE FUNCTION pfms_repair_process_rows(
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
  "itemName" text,
  "partName" text,
  "vendorName" text,
  "invoiceNumber" text,
  "totalRepairQty" double precision,
  "pendingQty" double precision,
  "repairedQty" double precision,
  "failedQty" double precision,
  "repairDate" timestamp,
  "repairBy" text,
  remarks text,
  images text[],
  sort_ts timestamp
)
LANGUAGE sql STABLE AS $$
  WITH neg_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "selectedVendorName"
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  mt_latest AS (
    SELECT DISTINCT ON ("liftNo") "liftNo", "partName", "rejectedRepairQty"
    FROM "pfms_material-testing"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  base AS (
    SELECT
      l."liftNo" AS id,
      CASE WHEN COALESCE(q."repairPendingQty", 0) > 0 THEN 'pending' ELSE 'completed' END AS status,
      COALESCE(g."indentNo", '') AS "indentNumber",
      COALESCE(l."liftNo", '') AS "liftNo",
      COALESCE(g."itemName", '-') AS "itemName",
      COALESCE(NULLIF(t."partName", ''), '-') AS "partName",
      COALESCE(n."selectedVendorName", '-') AS "vendorName",
      COALESCE(m."invoiceNumber", '-') AS "invoiceNumber",
      COALESCE(t."rejectedRepairQty", 0) AS "totalRepairQty",
      COALESCE(q."repairPendingQty", 0) AS "pendingQty",
      r."repairedQty",
      r."failedQty",
      r."repairDate",
      r."repairBy",
      r.remarks,
      COALESCE(r.images, '{}') AS images,
      r."timestamp" AS sort_ts,
      g."warehouseLocation" AS warehouse
    FROM pfms_repair_process r
    INNER JOIN pfms_lift l ON l."liftNo" = r."liftNo"
    INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
    LEFT JOIN pfms_lift_qc_resolution q ON q."liftNo" = r."liftNo"
    LEFT JOIN mt_latest t ON t."liftNo" = r."liftNo"
    LEFT JOIN "pfms_material-received" m ON m."liftNo" = r."liftNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    WHERE (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL'
       OR UPPER(TRIM(COALESCE(g.purchaser, ''))) = UPPER(TRIM(COALESCE(p_access, ''))))
      AND l."indentNo" NOT IN (SELECT "indentNo" FROM "pfms_order-cancellation" WHERE "liftNo" IS NULL AND "indentNo" IS NOT NULL)
      AND l."liftNo" NOT IN (SELECT "liftNo" FROM "pfms_order-cancellation" WHERE "liftNo" IS NOT NULL)
  )
  SELECT b.id, b.status, b."indentNumber", b."liftNo", b."itemName", b."partName", b."vendorName",
         b."invoiceNumber", b."totalRepairQty", b."pendingQty", b."repairedQty", b."failedQty",
         b."repairDate", b."repairBy", b.remarks, b.images, b.sort_ts
  FROM base b
  WHERE (p_location IS NULL OR p_location = 'All' OR b.warehouse = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNumber" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."liftNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."partName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."vendorName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      b."invoiceNumber" ILIKE '%' || p_search || '%' ESCAPE '\'
    );
$$;

CREATE OR REPLACE FUNCTION pfms_repair_process_counts(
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
  FROM pfms_repair_process_rows(p_role, p_access, p_location, p_search);
$$;

CREATE OR REPLACE FUNCTION pfms_repair_process_page(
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
    SELECT * FROM pfms_repair_process_rows(p_role, p_access, p_location, p_search) x
    WHERE x.status = p_tab
    ORDER BY x.sort_ts DESC NULLS LAST, x.id DESC
    LIMIT p_limit OFFSET p_offset
  ) r;
$$;

-- One repair round, atomically. Error codes (mapped to HTTP by the route):
--   RP400 bad input, RP404 repair row / ledger missing, RP409 already resolved or qty overshoot.
-- p_now / p_repair_date / p_planned_purchase_returns come from the app (local-time convention).
CREATE OR REPLACE FUNCTION pfms_repair_process_submit(
  p_lift_no text,
  p_repaired_qty numeric,
  p_failed_qty numeric,
  p_repair_date timestamp,
  p_repair_by text,
  p_remarks text,
  p_images text[],
  p_planned_purchase_returns timestamp,
  p_now timestamp
)
RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  r pfms_repair_process%ROWTYPE;
  q pfms_lift_qc_resolution%ROWTYPE;
  v_round numeric;
  v_pending double precision;
  v_repaired double precision;
  v_failed double precision;
BEGIN
  IF COALESCE(TRIM(p_lift_no), '') = '' THEN
    RAISE EXCEPTION 'Missing liftNo' USING ERRCODE = 'RP400';
  END IF;
  IF p_repaired_qty IS NULL OR p_failed_qty IS NULL OR p_repaired_qty < 0 OR p_failed_qty < 0
     OR p_repaired_qty <> TRUNC(p_repaired_qty) OR p_failed_qty <> TRUNC(p_failed_qty) THEN
    RAISE EXCEPTION 'Repaired and failed qty must be whole numbers, 0 or more' USING ERRCODE = 'RP400';
  END IF;
  v_round := p_repaired_qty + p_failed_qty;
  IF v_round <= 0 THEN
    RAISE EXCEPTION 'Enter a repaired or failed qty greater than 0' USING ERRCODE = 'RP400';
  END IF;

  SELECT * INTO r FROM pfms_repair_process WHERE "liftNo" = p_lift_no FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repair record not found for lift %', p_lift_no USING ERRCODE = 'RP404';
  END IF;
  SELECT * INTO q FROM pfms_lift_qc_resolution WHERE "liftNo" = p_lift_no FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Qty-resolution ledger not found for lift %', p_lift_no USING ERRCODE = 'RP404';
  END IF;

  IF q."isFullyResolved" OR COALESCE(q."repairPendingQty", 0) <= 0 THEN
    RAISE EXCEPTION 'Repair for lift % is already fully resolved', p_lift_no USING ERRCODE = 'RP409';
  END IF;
  IF v_round > q."repairPendingQty" THEN
    RAISE EXCEPTION 'Repaired + failed qty (%) exceeds pending repair qty (%) for lift %',
      v_round, q."repairPendingQty", p_lift_no USING ERRCODE = 'RP409';
  END IF;

  v_repaired := COALESCE(r."repairedQty", 0) + p_repaired_qty;
  v_failed := COALESCE(r."failedQty", 0) + p_failed_qty;
  v_pending := GREATEST(0, q."repairPendingQty" - v_round);

  UPDATE pfms_repair_process SET
    "timestamp" = p_now,
    "repairDate" = COALESCE(p_repair_date, r."repairDate", p_now),
    "repairBy" = COALESCE(NULLIF(p_repair_by, ''), r."repairBy"),
    "repairedQty" = v_repaired,
    "failedQty" = v_failed,
    remarks = COALESCE(NULLIF(p_remarks, ''), r.remarks),
    images = COALESCE(r.images, '{}') || COALESCE(p_images, '{}'),
    "plannedPurchaseReturns" = CASE WHEN v_pending = 0 AND v_failed > 0
      THEN COALESCE(p_planned_purchase_returns, r."plannedPurchaseReturns")
      ELSE r."plannedPurchaseReturns" END,
    "updatedAt" = p_now
  WHERE id = r.id;

  -- Fully resolved releases the lift to Serial Generation / Receipt in Tally.
  UPDATE pfms_lift_qc_resolution SET
    "repairPendingQty" = v_pending,
    "repairedQty" = v_repaired,
    "repairFailedQty" = v_failed,
    "isFullyResolved" = (v_pending = 0),
    "releasedAt" = CASE WHEN v_pending = 0 AND q."releasedAt" IS NULL THEN p_now ELSE q."releasedAt" END,
    "updatedAt" = p_now
  WHERE id = q.id;

  RETURN jsonb_build_object('repairPendingQty', v_pending, 'repairedQty', v_repaired,
                            'failedQty', v_failed, 'fullyResolved', v_pending = 0);
END;
$$;

GRANT EXECUTE ON FUNCTION pfms_repair_process_rows(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_repair_process_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_repair_process_page(text, text, text, text, text, int, int) TO anon, authenticated;
-- Writes: server (service role) only.
REVOKE ALL ON FUNCTION pfms_repair_process_submit(text, numeric, numeric, timestamp, text, text, text[], timestamp, timestamp) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_repair_process_submit(text, numeric, numeric, timestamp, text, text, text[], timestamp, timestamp) TO service_role;
