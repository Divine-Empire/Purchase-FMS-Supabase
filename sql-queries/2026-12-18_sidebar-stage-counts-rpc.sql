CREATE OR REPLACE FUNCTION pfms_sidebar_stage_counts(p_role text, p_access text)
RETURNS TABLE(stage_name text, pending_count bigint)
LANGUAGE sql
STABLE
AS $$
WITH visible_indents AS (
  SELECT ig."indentNo", ig.category, ig.quantity
  FROM pfms_indent_generation ig
  WHERE (
    UPPER(COALESCE(p_role, '')) = 'ADMIN'
    OR UPPER(COALESCE(p_access, 'ALL')) = 'ALL'
    OR UPPER(TRIM(COALESCE(ig.purchaser, ''))) = UPPER(COALESCE(p_access, ''))
  )
),
cancelled_broad AS (
  -- IS NOT NULL: one NULL in a NOT IN list would zero every count below.
  SELECT DISTINCT "indentNo" FROM "pfms_order-cancellation" WHERE "indentNo" IS NOT NULL
),
cancelled_indent_wide AS (
  SELECT DISTINCT "indentNo" FROM "pfms_order-cancellation" WHERE "liftNo" IS NULL
),
cancelled_lift AS (
  SELECT DISTINCT "liftNo" FROM "pfms_order-cancellation" WHERE "liftNo" IS NOT NULL
),
lift_totals AS (
  SELECT "indentNo", SUM("liftingQty") AS total_lifted
  FROM pfms_lift
  GROUP BY "indentNo"
),
-- Singular-embed stand-in: dashboard route.ts treats pfms_material-testing as a to-one
-- object per lift (mr.materialTesting / qc.pendingQty etc, not an array) even though the
-- table has no unique(liftNo) constraint — mirror that by taking the most recent row.
material_testing_latest AS (
  SELECT DISTINCT ON ("liftNo") "liftNo", id, "pendingQty", "rejectedReturnQty"
  FROM "pfms_material-testing"
  ORDER BY "liftNo", "timestamp" DESC
),

indent_approval AS (
  SELECT count(*) c FROM visible_indents vi
  WHERE vi."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND vi."indentNo" NOT LIKE 'IN-DIR-%'
    AND COALESCE(vi.category, '') <> 'Direct'
    AND NOT EXISTS (SELECT 1 FROM "pfms_indent-approval" a WHERE a."indentNo" = vi."indentNo")
),
update_3_vendors AS (
  SELECT count(*) c FROM visible_indents vi
  WHERE vi."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND EXISTS (SELECT 1 FROM "pfms_indent-approval" a WHERE a."indentNo" = vi."indentNo" AND LOWER(COALESCE(a.status, '')) = 'approved')
    AND NOT EXISTS (SELECT 1 FROM "pfms_update-3-vendors" u WHERE u."indentNo" = vi."indentNo")
),
negotiation AS (
  SELECT count(*) c FROM visible_indents vi
  WHERE vi."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND EXISTS (SELECT 1 FROM "pfms_update-3-vendors" u WHERE u."indentNo" = vi."indentNo")
    AND NOT EXISTS (SELECT 1 FROM pfms_negotiation n WHERE n."indentNo" = vi."indentNo")
),
po_entry AS (
  SELECT count(*) c FROM visible_indents vi
  WHERE vi."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND EXISTS (SELECT 1 FROM pfms_negotiation n WHERE n."indentNo" = vi."indentNo")
    AND NOT EXISTS (SELECT 1 FROM "pfms_po-entry" p WHERE p."indentNo" = vi."indentNo")
),
po_latest_fuv AS (
  SELECT DISTINCT ON ("indentNo") "indentNo", "poNumber"
  FROM "pfms_po-entry"
  ORDER BY "indentNo", "timestamp" DESC NULLS LAST
),
follow_up_vendor AS (
  SELECT COUNT(DISTINCT COALESCE(NULLIF(TRIM(p."poNumber"), ''), '__NO_PO__')) AS c
  FROM visible_indents vi
  JOIN po_latest_fuv p ON p."indentNo" = vi."indentNo"
  WHERE vi."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_indent_wide)
    AND EXISTS (SELECT 1 FROM pfms_negotiation n WHERE n."indentNo" = vi."indentNo")
    AND COALESCE((SELECT a."approvedQty" FROM "pfms_indent-approval" a WHERE a."indentNo" = vi."indentNo"), vi.quantity, 0)
        > COALESCE((SELECT lt.total_lifted FROM lift_totals lt WHERE lt."indentNo" = vi."indentNo"), 0)
),

transporter_follow_up AS (
  SELECT count(*) c FROM pfms_lift l
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_indent_wide)
    AND l."liftNo" NOT IN (SELECT "liftNo" FROM cancelled_lift)
    AND EXISTS (SELECT 1 FROM "pfms_transporter-follow-up" t WHERE t."liftNo" = l."liftNo" AND LOWER(COALESCE(t.status, '')) = 'intransit')
),
material_received AS (
  SELECT count(*) c FROM pfms_lift l
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND EXISTS (SELECT 1 FROM "pfms_transporter-follow-up" t WHERE t."liftNo" = l."liftNo" AND LOWER(COALESCE(t.status, '')) = 'received')
    AND NOT EXISTS (SELECT 1 FROM "pfms_material-received" m WHERE m."liftNo" = l."liftNo")
    AND l."plannedMaterialRcd" IS NOT NULL
),
serial_generation AS (
  SELECT count(*) c FROM pfms_lift l
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND EXISTS (SELECT 1 FROM "pfms_material-received" m WHERE m."liftNo" = l."liftNo")
    AND NOT EXISTS (SELECT 1 FROM "pfms_serial-number" s WHERE s."liftNo" = l."liftNo")
),
submit_invoice_ho AS (
  SELECT count(*) c FROM pfms_lift l
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND EXISTS (SELECT 1 FROM "pfms_tally-entry" te WHERE te."liftNo" = l."liftNo")
    AND NOT EXISTS (SELECT 1 FROM "pfms_submit-invoice-ho" sih WHERE sih."liftNo" = l."liftNo")
),
submit_invoice AS (
  SELECT count(*) c FROM pfms_lift l
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND EXISTS (SELECT 1 FROM "pfms_submit-invoice-ho" sih WHERE sih."liftNo" = l."liftNo")
    AND NOT EXISTS (SELECT 1 FROM "pfms_submit-invoice" si WHERE si."liftNo" = l."liftNo")
),
verification_by_accounts AS (
  SELECT count(*) c FROM pfms_lift l
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND EXISTS (SELECT 1 FROM "pfms_submit-invoice" si WHERE si."liftNo" = l."liftNo")
    AND NOT EXISTS (SELECT 1 FROM "pfms_accounts-verification" av WHERE av."liftNo" = l."liftNo")
),
vendor_payment AS (
  SELECT count(*) c FROM pfms_lift l
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND EXISTS (
      SELECT 1 FROM "pfms_vendor-payment-details" vp
      WHERE vp."liftNo" = l."liftNo" AND (vp."totalAmount" - vp."paidAmount") > 0
    )
),
freight_payments AS (
  SELECT count(*) c FROM pfms_lift l
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND EXISTS (
      SELECT 1 FROM "pfms_freight-payment-details" fp
      WHERE fp."liftNo" = l."liftNo" AND (fp."totalAmount" - fp."paidAmount") > 0
    )
),
return_approval AS (
  -- One pending item per purchase-return row without an approval (matched by returnId).
  SELECT count(*) c FROM "pfms_purchase-return" pr
  JOIN pfms_lift l ON l."liftNo" = pr."liftNo"
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND NOT EXISTS (SELECT 1 FROM "pfms_return-approval" ra WHERE ra."returnId" = pr.id)
),
repair_process AS (
  SELECT count(*) c FROM pfms_repair_process r
  JOIN pfms_lift l ON l."liftNo" = r."liftNo"
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  JOIN pfms_lift_qc_resolution q ON q."liftNo" = r."liftNo"
  WHERE q."repairPendingQty" > 0
    AND l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_indent_wide)
    AND l."liftNo" NOT IN (SELECT "liftNo" FROM cancelled_lift)
),

receipt_in_tally AS (
  SELECT count(*) c FROM pfms_lift l
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  JOIN "pfms_material-received" m ON m."liftNo" = l."liftNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND NOT EXISTS (SELECT 1 FROM "pfms_tally-entry" te WHERE te."liftNo" = l."liftNo")
    AND m."plannedTallyEntry" IS NOT NULL
    AND (
      LOWER(COALESCE(m."qcRequired", '')) <> 'yes'
      OR EXISTS (
        SELECT 1 FROM pfms_lift_qc_resolution qr
        WHERE qr."liftNo" = l."liftNo" AND qr."isFullyResolved" = true AND qr."releasedAt" IS NOT NULL
      )
    )
),
material_testing AS (
  SELECT count(*) c FROM pfms_lift l
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  JOIN "pfms_material-received" m ON m."liftNo" = l."liftNo"
  JOIN material_testing_latest qc ON qc."liftNo" = l."liftNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND LOWER(COALESCE(m."qcRequired", '')) = 'yes'
    AND COALESCE(qc."pendingQty", m."receivedQty", 0) > 0
),
purchase_return AS (
  -- One pending item per source row (every QC reject + every repair failure), same as the page.
  SELECT count(*) c FROM (
    SELECT mt.id, mt."liftNo" FROM "pfms_material-testing" mt
    WHERE mt."rejectedReturnQty" > 0 AND mt."plannedPurchaseReturns" IS NOT NULL
    UNION ALL
    SELECT r.id, r."liftNo" FROM pfms_repair_process r
    WHERE r."failedQty" > 0 AND r."plannedPurchaseReturns" IS NOT NULL
  ) s
  JOIN pfms_lift l ON l."liftNo" = s."liftNo"
  JOIN visible_indents vi ON vi."indentNo" = l."indentNo"
  WHERE l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    AND NOT EXISTS (SELECT 1 FROM "pfms_purchase-return" pr WHERE pr."sourceId" = s.id)
),
-- Global, not purchaser-scoped (matches the dashboard route's own comment) — p_role/p_access
-- are intentionally ignored here, only the broad cancellation exclusion applies.
warranty_claim AS (
  SELECT
    (
      SELECT count(*) FROM "pfms_serial-number" sn
      JOIN pfms_lift l ON l."liftNo" = sn."liftNo"
      WHERE sn."plannedWarrantyClaim" IS NOT NULL
        -- Only in-warranty serials are claimable; expired (view-only tab) and no-date ones are not counted.
        AND sn."warrantyExpiry" >= (now() AT TIME ZONE 'Asia/Kolkata')::date
        AND NOT EXISTS (SELECT 1 FROM "pfms_warranty-claim" wc WHERE wc."serialNo" = sn."serialNo")
        AND l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    )
    +
    (
      SELECT count(*) FROM "pfms_warranty-claim" wc
      JOIN "pfms_serial-number" sn ON sn."serialNo" = wc."serialNo"
      JOIN pfms_lift l ON l."liftNo" = sn."liftNo"
      WHERE LOWER(wc.status) = 'pending'
        AND l."indentNo" NOT IN (SELECT "indentNo" FROM cancelled_broad)
    ) AS c
)

SELECT 'Indent Approval', c FROM indent_approval
UNION ALL SELECT 'Update 3 Vendors', c FROM update_3_vendors
UNION ALL SELECT 'Negotiation', c FROM negotiation
UNION ALL SELECT 'PO Entry', c FROM po_entry
UNION ALL SELECT 'Follow-Up Vendor', c FROM follow_up_vendor
UNION ALL SELECT 'Transporter Follow-Up', c FROM transporter_follow_up
UNION ALL SELECT 'Material Received', c FROM material_received
UNION ALL SELECT 'Serial Generation', c FROM serial_generation
UNION ALL SELECT 'Submit Invoice (HO)', c FROM submit_invoice_ho
UNION ALL SELECT 'Submit Invoice', c FROM submit_invoice
UNION ALL SELECT 'Verification by Accounts', c FROM verification_by_accounts
UNION ALL SELECT 'Vendor Payment', c FROM vendor_payment
UNION ALL SELECT 'Freight Payments', c FROM freight_payments
UNION ALL SELECT 'Return Approval', c FROM return_approval
UNION ALL SELECT 'Receipt in Tally', c FROM receipt_in_tally
UNION ALL SELECT 'Material Testing', c FROM material_testing
UNION ALL SELECT 'Repair Process', c FROM repair_process
UNION ALL SELECT 'Purchase Return', c FROM purchase_return
UNION ALL SELECT 'Warranty Claim', c FROM warranty_claim;
$$;

GRANT EXECUTE ON FUNCTION pfms_sidebar_stage_counts(text, text) TO anon, authenticated;
