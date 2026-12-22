-- Material Received stage (Stage 7): true server-side pagination, search, and filter.
-- Replaces app/api/material-received/route.ts GET, which previously fetched ALL lifts +
-- nested joins (~2.92 MB, ~17s) on every cold load.

CREATE OR REPLACE FUNCTION pfms_material_received_counts(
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
    WHERE "indentNo" IS NOT NULL AND ("liftNo" IS NULL OR "liftNo" = '')
  ),
  cancelled_lifts AS (
    SELECT DISTINCT "liftNo"
    FROM "pfms_order-cancellation"
    WHERE "liftNo" IS NOT NULL AND "liftNo" <> ''
  ),
  tfu_latest AS (
    SELECT DISTINCT ON ("liftNo") "liftNo", status
    FROM "pfms_transporter-follow-up"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  mr_latest AS (
    SELECT DISTINCT ON ("liftNo") "liftNo", id, "invoiceNumber"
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
  base AS (
    SELECT
      g.purchaser,
      g."warehouseLocation",
      g."indentNo",
      l."liftNo",
      g."itemName",
      COALESCE(n."selectedVendorName", '-') AS vendor_name,
      COALESCE(p."poNumber", '-') AS po_number,
      COALESCE(m."invoiceNumber", '') AS invoice_number,
      CASE
        WHEN m.id IS NOT NULL THEN 'completed'
        WHEN LOWER(COALESCE(t.status, '')) = 'received' THEN 'pending'
        ELSE NULL
      END AS status
    FROM pfms_lift l
    INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
    LEFT JOIN mr_latest m ON m."liftNo" = l."liftNo"
    LEFT JOIN tfu_latest t ON t."liftNo" = l."liftNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    WHERE l."plannedMaterialRcd" IS NOT NULL
  ),
  filtered AS (
    SELECT * FROM base b
    WHERE b.status IS NOT NULL
      AND NOT (
        b.status = 'pending'
        AND (
          b."indentNo" IN (SELECT "indentNo" FROM cancelled_indents)
          OR b."liftNo" IN (SELECT "liftNo" FROM cancelled_lifts)
        )
      )
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR b.purchaser ILIKE p_access)
      AND (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        b."indentNo" ILIKE '%' || p_search || '%' OR
        b."itemName" ILIKE '%' || p_search || '%' OR
        b.vendor_name ILIKE '%' || p_search || '%' OR
        b.po_number ILIKE '%' || p_search || '%' OR
        b.invoice_number ILIKE '%' || p_search || '%'
      )
  )
  SELECT
    COUNT(*) FILTER (WHERE status = 'pending') AS pending_count,
    COUNT(*) FILTER (WHERE status = 'completed') AS history_count
  FROM filtered;
$$;

CREATE OR REPLACE FUNCTION pfms_material_received_page(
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
  "nextFollowUpDate" timestamp,
  remarks text,
  "itemName" text,
  "liftingQty" double precision,
  "transporterName" text,
  "vehicleNo" text,
  "contactNo" text,
  "lrNo" text,
  "dispatchDate" timestamp,
  "freightAmount" double precision,
  "advanceAmount" double precision,
  "paymentDate" timestamp,
  "paymentStatus" text,
  "biltyCopy" text,
  "poCopy" text,
  warehouse text,
  "invoiceNumber" text,
  "qcRequirement" text,
  planned6 timestamp,
  actual6 timestamp,
  "invoiceType" text,
  "receivedQty" double precision,
  "invoiceDate" timestamp,
  "extraFreight" double precision,
  "receivedItemImage" text,
  "billAttachment" text,
  "paymentAmountHydra" double precision,
  "paymentAmountLabour" double precision,
  "paymentAmountHamali" double precision,
  "receiptLiftNumber" text,
  "damagedQty" double precision,
  "damageReason" text,
  "damageImage" text,
  "productClaim" text,
  "warrantyClaim" text,
  duration integer,
  "warrantyExpiry" timestamp,
  "productExpiry" timestamp,
  purchaser text,
  "godownLocation" text,
  indent_num_sort bigint
)
LANGUAGE sql STABLE AS $$
  WITH cancelled_indents AS (
    SELECT DISTINCT "indentNo"
    FROM "pfms_order-cancellation"
    WHERE "indentNo" IS NOT NULL AND ("liftNo" IS NULL OR "liftNo" = '')
  ),
  cancelled_lifts AS (
    SELECT DISTINCT "liftNo"
    FROM "pfms_order-cancellation"
    WHERE "liftNo" IS NOT NULL AND "liftNo" <> ''
  ),
  tfu_latest AS (
    SELECT DISTINCT ON ("liftNo") "liftNo", status
    FROM "pfms_transporter-follow-up"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  mr_latest AS (
    SELECT DISTINCT ON ("liftNo")
      "liftNo", id, "timestamp", "invoiceType", "invoiceNumber", "invoiceDate",
      "receivedQty", "receivedItemImage", "billAttachment", "qcRequired",
      "extraFreight", "hydraAmt", "labourAmt", "hamaliAmt", "damagedQty",
      "damageReason", "damageImage", "productExpiry", "productExpiryDate",
      warranty, "warrantyDuration", "warrantyExpiry", "godownLocation"
    FROM "pfms_material-received"
    ORDER BY "liftNo", "timestamp" DESC NULLS LAST
  ),
  neg_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "selectedVendorName"
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  po_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "poNumber", "poCopy"
    FROM "pfms_po-entry"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  base AS (
    SELECT
      (COALESCE(g."indentNo", '') || '_' || COALESCE(l."liftNo", '')) AS id,
      CASE
        WHEN m.id IS NOT NULL THEN 'completed'
        WHEN LOWER(COALESCE(t.status, '')) = 'received' THEN 'pending'
        ELSE NULL
      END AS status,
      COALESCE(g."indentNo", '') AS "indentNumber",
      COALESCE(l."liftNo", '') AS "liftNo",
      COALESCE(n."selectedVendorName", '-') AS "vendorName",
      COALESCE(p."poNumber", '-') AS "poNumber",
      l."followUpDate" AS "nextFollowUpDate",
      COALESCE(l.remarks, '') AS remarks,
      COALESCE(g."itemName", '') AS "itemName",
      COALESCE(l."liftingQty", 0) AS "liftingQty",
      COALESCE(l."transporterName", '') AS "transporterName",
      COALESCE(l."vehicleNo", '') AS "vehicleNo",
      COALESCE(l."contactNo", '') AS "contactNo",
      COALESCE(l."lrNo", '') AS "lrNo",
      l."dispatchDate",
      l."freightAmount",
      l."advanceAmount",
      l."paymentDate",
      COALESCE(l."paymentStatus", '') AS "paymentStatus",
      COALESCE(l."biltyCopy", '') AS "biltyCopy",
      COALESCE(p."poCopy", '') AS "poCopy",
      COALESCE(g."warehouseLocation", '') AS warehouse,
      COALESCE(m."invoiceNumber", '') AS "invoiceNumber",
      COALESCE(m."qcRequired", '') AS "qcRequirement",
      l."plannedMaterialRcd" AS planned6,
      m."timestamp" AS actual6,
      COALESCE(m."invoiceType", '') AS "invoiceType",
      m."receivedQty",
      m."invoiceDate",
      m."extraFreight",
      COALESCE(m."receivedItemImage", '') AS "receivedItemImage",
      COALESCE(m."billAttachment", '') AS "billAttachment",
      m."hydraAmt" AS "paymentAmountHydra",
      m."labourAmt" AS "paymentAmountLabour",
      m."hamaliAmt" AS "paymentAmountHamali",
      COALESCE(l."liftNo", '') AS "receiptLiftNumber",
      m."damagedQty",
      COALESCE(m."damageReason", '') AS "damageReason",
      COALESCE(m."damageImage", '') AS "damageImage",
      COALESCE(m."productExpiry", '') AS "productClaim",
      COALESCE(m.warranty, '') AS "warrantyClaim",
      m."warrantyDuration" AS duration,
      m."warrantyExpiry",
      m."productExpiryDate" AS "productExpiry",
      g.purchaser,
      COALESCE(m."godownLocation", '') AS "godownLocation",
      NULLIF(regexp_replace(g."indentNo", '\D', '', 'g'), '')::bigint AS indent_num_sort
    FROM pfms_lift l
    INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
    LEFT JOIN mr_latest m ON m."liftNo" = l."liftNo"
    LEFT JOIN tfu_latest t ON t."liftNo" = l."liftNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    WHERE l."plannedMaterialRcd" IS NOT NULL
  )
  SELECT * FROM base b
  WHERE b.status = p_tab
    AND NOT (
      b.status = 'pending'
      AND (
        b."indentNumber" IN (SELECT "indentNo" FROM cancelled_indents)
        OR b."liftNo" IN (SELECT "liftNo" FROM cancelled_lifts)
      )
    )
    AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR b.purchaser ILIKE p_access)
    AND (p_location IS NULL OR p_location = 'All' OR b.warehouse = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      b."indentNumber" ILIKE '%' || p_search || '%' OR
      b."itemName" ILIKE '%' || p_search || '%' OR
      b."vendorName" ILIKE '%' || p_search || '%' OR
      b."poNumber" ILIKE '%' || p_search || '%' OR
      b."invoiceNumber" ILIKE '%' || p_search || '%'
    )
  ORDER BY
    CASE WHEN p_sort_desc THEN b.indent_num_sort END DESC NULLS LAST,
    CASE WHEN p_sort_desc THEN b."indentNumber" END DESC,
    CASE WHEN NOT p_sort_desc THEN b.indent_num_sort END ASC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN b."indentNumber" END ASC,
    b."liftNo" DESC
  LIMIT p_limit OFFSET p_offset;
$$;

GRANT EXECUTE ON FUNCTION pfms_material_received_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_material_received_page(text, text, text, text, text, boolean, int, int) TO anon, authenticated;
