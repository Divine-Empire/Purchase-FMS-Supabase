-- Follow-Up Vendor stage (Stage 6): true server-side pagination, search, filter, and
-- Pending PO-number grouping (Option A collapsible accordion). Replaces
-- app/api/follow-up-vendor/route.ts GET, which previously fetched ALL PO-backed indents
-- (with 3-vendor quotes) + ALL lifts (~5.1 MB per call) on every cold load.
--
-- Key contracts:
-- - Pending counts BOTH pending_po_count (shown on Pending tab badge & Sidebar) and
--   pending_indent_count (total underlying indent lines).
-- - Pending page paginates BY PO GROUP (LIMIT/OFFSET over distinct poNumber), returning
--   each PO's full `items` jsonb array so a PO's indents are NEVER split across two pages.
-- - History page returns flat lift-level rows joined with planned5/actual5 (fixes the
--   previous O(N*M) client lookup in follow-up-vendor-history.tsx).

CREATE OR REPLACE FUNCTION pfms_follow_up_vendor_counts(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  pending_po_count bigint,
  pending_indent_count bigint,
  history_count bigint
)
LANGUAGE sql STABLE AS $$
  WITH lift_totals AS (
    SELECT "indentNo", SUM(COALESCE("liftingQty", 0)) AS total_lifted
    FROM pfms_lift
    GROUP BY "indentNo"
  ),
  cancelled_indents AS (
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
  app_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "approvedQty"
    FROM "pfms_indent-approval"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  pending_filtered AS (
    SELECT
      g."indentNo",
      COALESCE(NULLIF(TRIM(p."poNumber"), ''), '__NO_PO__') AS po_key
    FROM pfms_indent_generation g
    INNER JOIN neg_latest n ON n."indentNo" = g."indentNo"
    INNER JOIN po_latest p ON p."indentNo" = g."indentNo"
    LEFT JOIN app_latest a ON a."indentNo" = g."indentNo"
    LEFT JOIN lift_totals lt ON lt."indentNo" = g."indentNo"
    WHERE g."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_indents)
      AND GREATEST(0, COALESCE(a."approvedQty", g.quantity, 0) - COALESCE(lt.total_lifted, 0)) > 0
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR g.purchaser ILIKE p_access)
      AND (p_location IS NULL OR p_location = 'All' OR g."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        g."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        g."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(n."selectedVendorName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(p."poNumber", '') ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  ),
  history_filtered AS (
    SELECT l.id
    FROM pfms_lift l
    INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
    LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
    LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
    WHERE l."liftNo" NOT IN (SELECT "liftNo" FROM cancelled_lifts)
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR g.purchaser ILIKE p_access)
      AND (p_location IS NULL OR p_location = 'All' OR g."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        l."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        g."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(n."selectedVendorName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(p."poNumber", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(l."liftNo", '') ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  )
  SELECT
    (SELECT COUNT(DISTINCT po_key) FROM pending_filtered) AS pending_po_count,
    (SELECT COUNT(*) FROM pending_filtered) AS pending_indent_count,
    (SELECT COUNT(*) FROM history_filtered) AS history_count;
$$;

CREATE OR REPLACE FUNCTION pfms_follow_up_vendor_pending_pos(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL,
  p_sort_desc boolean DEFAULT false,
  p_limit int DEFAULT 25,
  p_offset int DEFAULT 0
)
RETURNS TABLE (
  po_key text,
  po_number text,
  vendor_name text,
  indent_count bigint,
  total_approved_qty double precision,
  total_lifted_qty double precision,
  total_pending_qty double precision,
  basic_value_sum double precision,
  total_with_tax_sum double precision,
  po_copy text,
  planned_date timestamp,
  estimated_date timestamp,
  has_multi_vendor boolean,
  items jsonb
)
LANGUAGE sql STABLE AS $$
  WITH lift_totals AS (
    SELECT
      "indentNo",
      SUM(COALESCE("liftingQty", 0)) AS total_lifted,
      MIN("timestamp") AS first_lift_ts
    FROM pfms_lift
    GROUP BY "indentNo"
  ),
  cancelled_indents AS (
    SELECT DISTINCT "indentNo"
    FROM "pfms_order-cancellation"
    WHERE "liftNo" IS NULL OR "liftNo" = ''
  ),
  neg_latest AS (
    SELECT DISTINCT ON ("indentNo")
      "indentNo", "selectedVendorName", "finalApprovedBy", "negotiationRemarks"
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  po_latest AS (
    SELECT DISTINCT ON ("indentNo")
      "indentNo", "poNumber", "basicValue", "totalWithTax", hsn, "poCopy", gst,
      "pkgAmount", "pkgGST", "plannedFollowUpVendor", "estimatedFollowUpVendor", "remarksFollowUpVendor"
    FROM "pfms_po-entry"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  app_latest AS (
    SELECT DISTINCT ON ("indentNo")
      "indentNo", "approvedQty", "approvedBy", "vendorType", remarks, "imgOptional"
    FROM "pfms_indent-approval"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  u3v_latest AS (
    SELECT DISTINCT ON ("indentNo")
      "indentNo", "vendor1Rate", "vendor1Terms", "vendor1DeliveryDate",
      "vendor1WarrantyType", "vendor1Attachment"
    FROM "pfms_update-3-vendors"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  pending_rows AS (
    SELECT
      COALESCE(NULLIF(TRIM(p."poNumber"), ''), '__NO_PO__') AS po_key,
      COALESCE(NULLIF(TRIM(p."poNumber"), ''), '') AS po_number,
      g."indentNo",
      g."timestamp" AS created_at,
      g."createdBy",
      g.category,
      g."itemName",
      g.quantity,
      g."warehouseLocation",
      g."leadTime",
      g.purchaser,
      COALESCE(a."approvedQty", g.quantity, 0) AS approved_qty,
      COALESCE(a."approvedBy", 'Auto-Approved') AS approved_by,
      COALESCE(a."vendorType", '') AS vendor_type,
      COALESCE(a.remarks, '') AS indent_remarks,
      COALESCE(a."imgOptional", '') AS img,
      COALESCE(n."selectedVendorName", '') AS final_vendor_name,
      u."vendor1Rate" AS vendor_rate,
      COALESCE(u."vendor1Terms", '') AS vendor_terms,
      u."vendor1DeliveryDate" AS vendor_delivery_date,
      COALESCE(u."vendor1WarrantyType", '') AS vendor_warranty_type,
      COALESCE(u."vendor1Attachment", '') AS vendor_attachment,
      COALESCE(p."basicValue", 0) AS basic_value,
      COALESCE(p."totalWithTax", 0) AS total_with_tax,
      COALESCE(p."poCopy", '') AS po_copy,
      COALESCE(p.gst, '') AS gst,
      COALESCE(p.hsn, '') AS hsn,
      p."pkgAmount" AS pkg_amount,
      COALESCE(p."pkgGST", '') AS pkg_gst,
      p."plannedFollowUpVendor" AS planned5,
      lt.first_lift_ts AS actual5,
      p."estimatedFollowUpVendor" AS estimated_date,
      COALESCE(p."remarksFollowUpVendor", '') AS remarks_follow_up,
      COALESCE(lt.total_lifted, 0) AS total_lifted,
      GREATEST(0, COALESCE(a."approvedQty", g.quantity, 0) - COALESCE(lt.total_lifted, 0)) AS pending_lifted,
      NULLIF(regexp_replace(g."indentNo", '\D', '', 'g'), '')::bigint AS indent_num_sort
    FROM pfms_indent_generation g
    INNER JOIN neg_latest n ON n."indentNo" = g."indentNo"
    INNER JOIN po_latest p ON p."indentNo" = g."indentNo"
    LEFT JOIN app_latest a ON a."indentNo" = g."indentNo"
    LEFT JOIN u3v_latest u ON u."indentNo" = g."indentNo"
    LEFT JOIN lift_totals lt ON lt."indentNo" = g."indentNo"
    WHERE g."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_indents)
      AND GREATEST(0, COALESCE(a."approvedQty", g.quantity, 0) - COALESCE(lt.total_lifted, 0)) > 0
      AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR g.purchaser ILIKE p_access)
      AND (p_location IS NULL OR p_location = 'All' OR g."warehouseLocation" = p_location)
      AND (
        p_search IS NULL OR p_search = '' OR
        g."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        g."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(n."selectedVendorName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
        COALESCE(p."poNumber", '') ILIKE '%' || p_search || '%' ESCAPE '\'
      )
  )
  SELECT
    pr.po_key,
    MAX(pr.po_number) AS po_number,
    MIN(NULLIF(pr.final_vendor_name, '')) AS vendor_name,
    COUNT(*) AS indent_count,
    SUM(pr.approved_qty) AS total_approved_qty,
    SUM(pr.total_lifted) AS total_lifted_qty,
    SUM(pr.pending_lifted) AS total_pending_qty,
    SUM(pr.basic_value) AS basic_value_sum,
    SUM(pr.total_with_tax) AS total_with_tax_sum,
    MAX(NULLIF(pr.po_copy, '')) AS po_copy,
    MIN(pr.planned5) AS planned_date,
    MAX(pr.estimated_date) AS estimated_date,
    (COUNT(DISTINCT COALESCE(TRIM(pr.final_vendor_name), '')) > 1) AS has_multi_vendor,
    jsonb_agg(
      jsonb_build_object(
        'indentNumber', pr."indentNo",
        'createdAt', pr.created_at,
        'createdBy', pr."createdBy",
        'category', pr.category,
        'itemName', pr."itemName",
        'quantity', pr.quantity,
        'warehouseLocation', pr."warehouseLocation",
        'leadTime', pr."leadTime",
        'purchaser', pr.purchaser,
        'approvedQty', pr.approved_qty,
        'approvedBy', pr.approved_by,
        'vendorType', pr.vendor_type,
        'indentRemarks', pr.indent_remarks,
        'img', pr.img,
        'finalVendorName', pr.final_vendor_name,
        'vendor1Rate', pr.vendor_rate,
        'vendor1Terms', pr.vendor_terms,
        'vendor1DeliveryDate', pr.vendor_delivery_date,
        'vendor1WarrantyType', pr.vendor_warranty_type,
        'vendor1Attachment', pr.vendor_attachment,
        'poNumber', pr.po_number,
        'basicValue', pr.basic_value,
        'totalWithTax', pr.total_with_tax,
        'poCopy', pr.po_copy,
        'gst', pr.gst,
        'hsn', pr.hsn,
        'pkgAmount', pr.pkg_amount,
        'pkgGST', pr.pkg_gst,
        'planned5', pr.planned5,
        'actual5', pr.actual5,
        'estimatedDate', pr.estimated_date,
        'remarksFollowUp', pr.remarks_follow_up,
        'totalLifted', pr.total_lifted,
        'pendingLifted', pr.pending_lifted
      )
      ORDER BY
        CASE WHEN p_sort_desc THEN pr.indent_num_sort END DESC NULLS LAST,
        CASE WHEN NOT p_sort_desc THEN pr.indent_num_sort END ASC NULLS LAST,
        pr."indentNo" ASC
    ) AS items
  FROM pending_rows pr
  GROUP BY pr.po_key
  ORDER BY
    CASE WHEN p_sort_desc THEN MAX(pr.indent_num_sort) END DESC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN MIN(pr.indent_num_sort) END ASC NULLS LAST,
    pr.po_key ASC
  LIMIT p_limit OFFSET p_offset;
$$;

CREATE OR REPLACE FUNCTION pfms_follow_up_vendor_history_page(
  p_role text DEFAULT NULL,
  p_access text DEFAULT 'ALL',
  p_location text DEFAULT 'All',
  p_search text DEFAULT NULL,
  p_sort_desc boolean DEFAULT true,
  p_limit int DEFAULT 25,
  p_offset int DEFAULT 0
)
RETURNS TABLE (
  id text,
  "indentNumber" text,
  "liftNo" text,
  "vendorName" text,
  "poNumber" text,
  planned5 timestamp,
  actual5 timestamp,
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
  purchaser text,
  "warehouseLocation" text,
  "liftTimestamp" timestamp
)
LANGUAGE sql STABLE AS $$
  WITH cancelled_lifts AS (
    SELECT DISTINCT "liftNo"
    FROM "pfms_order-cancellation"
    WHERE "liftNo" IS NOT NULL AND "liftNo" <> ''
  ),
  first_lift_per_indent AS (
    SELECT "indentNo", MIN("timestamp") AS first_ts
    FROM pfms_lift
    GROUP BY "indentNo"
  ),
  neg_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "selectedVendorName"
    FROM pfms_negotiation
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  ),
  po_latest AS (
    SELECT DISTINCT ON ("indentNo") "indentNo", "poNumber", "plannedFollowUpVendor"
    FROM "pfms_po-entry"
    ORDER BY "indentNo", "timestamp" DESC NULLS LAST
  )
  SELECT
    l.id,
    l."indentNo" AS "indentNumber",
    l."liftNo",
    COALESCE(n."selectedVendorName", '-') AS "vendorName",
    COALESCE(p."poNumber", '-') AS "poNumber",
    p."plannedFollowUpVendor" AS planned5,
    fl.first_ts AS actual5,
    l."followUpDate" AS "nextFollowUpDate",
    COALESCE(l.remarks, '') AS remarks,
    COALESCE(g."itemName", '') AS "itemName",
    l."liftingQty",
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
    g.purchaser,
    COALESCE(g."warehouseLocation", '') AS "warehouseLocation",
    l."timestamp" AS "liftTimestamp"
  FROM pfms_lift l
  INNER JOIN pfms_indent_generation g ON g."indentNo" = l."indentNo"
  LEFT JOIN neg_latest n ON n."indentNo" = g."indentNo"
  LEFT JOIN po_latest p ON p."indentNo" = g."indentNo"
  LEFT JOIN first_lift_per_indent fl ON fl."indentNo" = g."indentNo"
  WHERE l."liftNo" NOT IN (SELECT "liftNo" FROM cancelled_lifts)
    AND (UPPER(COALESCE(p_role, '')) = 'ADMIN' OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL' OR g.purchaser ILIKE p_access)
    AND (p_location IS NULL OR p_location = 'All' OR g."warehouseLocation" = p_location)
    AND (
      p_search IS NULL OR p_search = '' OR
      l."indentNo" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      g."itemName" ILIKE '%' || p_search || '%' ESCAPE '\' OR
      COALESCE(n."selectedVendorName", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
      COALESCE(p."poNumber", '') ILIKE '%' || p_search || '%' ESCAPE '\' OR
      COALESCE(l."liftNo", '') ILIKE '%' || p_search || '%' ESCAPE '\'
    )
  ORDER BY
    CASE WHEN p_sort_desc THEN l."timestamp" END DESC NULLS LAST,
    CASE WHEN NOT p_sort_desc THEN l."timestamp" END ASC NULLS LAST,
    l."liftNo" DESC
  LIMIT p_limit OFFSET p_offset;
$$;

GRANT EXECUTE ON FUNCTION pfms_follow_up_vendor_counts(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_follow_up_vendor_pending_pos(text, text, text, text, boolean, int, int) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pfms_follow_up_vendor_history_page(text, text, text, text, boolean, int, int) TO anon, authenticated;
