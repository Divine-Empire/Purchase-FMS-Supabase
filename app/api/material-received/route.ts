import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";
import { resolveGodown, pushToIms } from "@/lib/ims-sync";
import { isGodownLabel } from "@/lib/godowns";

// Shared filter params for both RPCs so tab badges and rows always agree.
// See sql-queries/2026-12-21_material-received-rpc-pagination.sql.
function feedFilterParams(params: URLSearchParams) {
  const search = (params.get("search") || "").trim();
  const location = params.get("location") || "All";
  const role = params.get("role") || "";
  const records = params.get("records") || "";
  const access = (records || "ALL").trim().toUpperCase();
  return {
    p_role: role,
    p_access: role.toUpperCase() === "ADMIN" ? "ALL" : access,
    p_location: location,
    p_search: search || null,
  };
}

function mapRpcRow(row: any) {
  return {
    id: row.id,
    rowIndex: null,
    stage: 7,
    status: row.status,
    data: {
      indentNumber: row.indentNumber || "",
      liftNo: row.liftNo || "",
      vendorName: row.vendorName || "-",
      poNumber: row.poNumber || "-",
      nextFollowUpDate: row.nextFollowUpDate || "",
      remarks: row.remarks || "",
      itemName: row.itemName || "",
      liftingQty: row.liftingQty ?? 0,
      transporterName: row.transporterName || "",
      vehicleNo: row.vehicleNo || "",
      contactNo: row.contactNo || "",
      lrNo: row.lrNo || "",
      dispatchDate: row.dispatchDate || "",
      freightAmount: row.freightAmount ?? "",
      advanceAmount: row.advanceAmount ?? "",
      paymentDate: row.paymentDate || "",
      paymentStatus: row.paymentStatus || "",
      biltyCopy: row.biltyCopy || "",
      poCopy: row.poCopy || "",
      warehouse: row.warehouse || "",
      invoiceNumber: row.invoiceNumber || "",
      qcRequirement: row.qcRequirement || "",
      planned6: row.planned6 || "",
      actual6: row.actual6 || null,
      invoiceType: row.invoiceType || "",
      receivedQty: row.receivedQty ?? "",
      invoiceDate: row.invoiceDate || "",
      extraFreight: row.extraFreight ?? "",
      receivedItemImage: row.receivedItemImage || "",
      billAttachment: row.billAttachment || "",
      paymentAmountHydra: row.paymentAmountHydra ?? "",
      paymentAmountLabour: row.paymentAmountLabour ?? "",
      paymentAmountHamali: row.paymentAmountHamali ?? "",
      receiptLiftNumber: row.receiptLiftNumber || row.liftNo || "",
      damagedQty: row.damagedQty ?? "",
      damageReason: row.damageReason || "",
      damageImage: row.damageImage || "",
      productClaim: row.productClaim || "",
      warrantyClaim: row.warrantyClaim || "",
      duration: row.duration ?? "",
      warrantyExpiry: row.warrantyExpiry || "",
      productExpiry: row.productExpiry || "",
      purchaser: row.purchaser || null,
      godownLocation: row.godownLocation || "",
    },
  };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams: params } = new URL(request.url);
    const tab = params.get("tab") === "history" ? "completed" : "pending";
    const page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(params.get("pageSize") || "25", 10) || 25));
    const indentFilter = params.get("indentFilter") || "no_filter";
    const feedParams = feedFilterParams(params);

    const { data: countsRow, error: countsError } = await supabase
      .rpc("pfms_material_received_counts", feedParams)
      .single();
    if (countsError) throw countsError;

    const pendingCount = Number((countsRow as any)?.pending_count) || 0;
    const historyCount = Number((countsRow as any)?.history_count) || 0;

    if (params.get("counts") === "true") {
      return NextResponse.json({ success: true, pendingCount, historyCount });
    }

    const { data: rows, error } = await supabase.rpc("pfms_material_received_page", {
      ...feedParams,
      p_tab: tab,
      p_sort_desc: indentFilter === "decreasing",
      p_limit: pageSize,
      p_offset: (page - 1) * pageSize,
    });
    if (error) throw error;

    return NextResponse.json({
      success: true,
      data: (rows || []).map(mapRpcRow),
      totalCount: tab === "pending" ? pendingCount : historyCount,
      pendingCount,
      historyCount,
    });
  } catch (error: any) {
    console.error("Error in material-received GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action } = body;

    // Edit an already-completed Material Received record (admin-only, from the History tab).
    // Received Qty / QC Required are NOT plain leaf values — they drive Material Testing's
    // pendingQty math and the pfms_lift_qc_resolution ledger, so this guards against edits
    // that would silently corrupt already-in-progress QC/Repair state.
    if (action === "editHistory") {
      const { liftNo, invoiceNumber, receivedQty, qcRequired, billAttachment } = body;

      if (!liftNo) {
        return NextResponse.json({ success: false, error: "Missing liftNo" }, { status: 400 });
      }

      const { data: existing, error: fetchError } = await supabase
        .from("pfms_material-received")
        .select("*")
        .eq("liftNo", liftNo)
        .maybeSingle();
      if (fetchError) throw fetchError;
      if (!existing) {
        return NextResponse.json({ success: false, error: `No material-received record found for lift ${liftNo}` }, { status: 404 });
      }

      const editNow = getLocalTimestamp();

      // Has this lift already moved past Material Received (into Serial Generation /
      // Receipt in Tally)? If so, Received Qty / QC Required must not change anymore —
      // those downstream records were built off the original values.
      const [{ data: serials }, { data: tally }] = await Promise.all([
        supabase.from("pfms_serial-number").select("id").eq("liftNo", liftNo).limit(1),
        supabase.from("pfms_tally-entry").select("id").eq("liftNo", liftNo).limit(1),
      ]);
      const alreadyProgressedDownstream = (serials && serials.length > 0) || (tally && tally.length > 0);

      const receivedQtyChanged = receivedQty !== undefined && parseFloat(receivedQty) !== existing.receivedQty;
      const qcRequiredChanged = qcRequired !== undefined && qcRequired !== existing.qcRequired;

      if ((receivedQtyChanged || qcRequiredChanged) && alreadyProgressedDownstream) {
        return NextResponse.json({
          success: false,
          error: "This lift has already reached Serial Generation / Receipt in Tally — Received Qty and QC Required can no longer be edited.",
        }, { status: 400 });
      }

      // Fetch related rows needed to validate/cascade the two sensitive fields.
      const { data: testing } = await supabase
        .from("pfms_material-testing")
        .select("*")
        .eq("liftNo", liftNo)
        .maybeSingle();
      const { data: ledger } = await supabase
        .from("pfms_lift_qc_resolution")
        .select("*")
        .eq("liftNo", liftNo)
        .maybeSingle();
      const { data: repair } = await supabase
        .from("pfms_repair_process")
        .select("id")
        .eq("liftNo", liftNo)
        .maybeSingle();

      const testingHasProgress = !!testing && ((testing.approvedQty || 0) > 0 || (testing.rejectedQty || 0) > 0);

      if (qcRequiredChanged && (testingHasProgress || repair)) {
        return NextResponse.json({
          success: false,
          error: "QC Required cannot be changed — Material Testing (or Repair Process) has already recorded progress for this lift.",
        }, { status: 400 });
      }

      const newReceivedQty = receivedQtyChanged ? parseFloat(receivedQty) || 0 : existing.receivedQty;

      if (receivedQtyChanged && testing) {
        const consumedQty = (testing.approvedQty || 0) + (testing.rejectedQty || 0);
        if (newReceivedQty < consumedQty) {
          return NextResponse.json({
            success: false,
            error: `Received Qty cannot be less than the qty already tested (${consumedQty}).`,
          }, { status: 400 });
        }
      }

      // 1. Update the material-received row itself
      const { error: updateError } = await supabase
        .from("pfms_material-received")
        .update({
          invoiceNumber: invoiceNumber !== undefined ? invoiceNumber : undefined,
          receivedQty: receivedQtyChanged ? newReceivedQty : undefined,
          qcRequired: qcRequiredChanged ? qcRequired : undefined,
          billAttachment: billAttachment !== undefined ? billAttachment : undefined,
          updatedAt: editNow,
        })
        .eq("liftNo", liftNo);
      if (updateError) throw updateError;

      // 2. Cascade Received Qty into Material Testing's pendingQty + the ledger
      if (receivedQtyChanged && testing) {
        const newPendingQty = Math.max(0, newReceivedQty - (testing.approvedQty || 0) - (testing.rejectedQty || 0));
        await supabase
          .from("pfms_material-testing")
          .update({ pendingQty: newPendingQty, updatedAt: editNow })
          .eq("liftNo", liftNo);

        if (ledger) {
          await supabase
            .from("pfms_lift_qc_resolution")
            .update({ receivedQty: newReceivedQty, pendingQcQty: newPendingQty, updatedAt: editNow })
            .eq("liftNo", liftNo);
        }
      }

      // 3. QC Required toggle (only reachable here when there is zero progress to lose)
      if (qcRequiredChanged) {
        if (qcRequired === "yes" && !testing) {
          // "No" -> "Yes": create the Material Testing row + qty-resolution ledger row
          await supabase.from("pfms_material-testing").insert({
            id: randomUUID(),
            timestamp: editNow,
            liftNo,
            pendingQty: newReceivedQty,
            approvedQty: 0,
            rejectedQty: 0,
            rejectedRepairQty: 0,
            rejectedReturnQty: 0,
            createdAt: editNow,
            updatedAt: editNow,
          });
          await supabase.from("pfms_lift_qc_resolution").insert({
            id: randomUUID(),
            liftNo,
            receivedQty: newReceivedQty,
            pendingQcQty: newReceivedQty,
            passedQty: 0,
            repairPendingQty: 0,
            repairedQty: 0,
            repairFailedQty: 0,
            isFullyResolved: false,
            createdAt: editNow,
            updatedAt: editNow,
          });
        } else if (qcRequired === "no" && testing) {
          // "Yes" -> "No": safe to remove — guarded above to only reach here with zero progress
          await supabase.from("pfms_material-testing").delete().eq("liftNo", liftNo);
          await supabase.from("pfms_lift_qc_resolution").delete().eq("liftNo", liftNo);
        }
      }

      return NextResponse.json({ success: true });
    }

    const { records } = body;

    if (!records || records.length === 0) {
      return NextResponse.json({ success: false, error: "No records to process" }, { status: 400 });
    }

    const now = getLocalTimestamp();

    if (action === "recordMaterialReceived") {
      // The receiving user's own godown (re-read from their profile, not
      // trusted from the browser) books this IN; a user with none set can
      // still pick one on the form.
      const profileGodown = await resolveGodown(body.username, null);
      const movements: { liftNo: string; godown: string | null }[] = [];

      for (const item of records) {
        const liftNo = item.liftNo || item.data?.liftNo;
        const form = item.form || item;
        const godown = profileGodown ?? (isGodownLabel(form.godownLocation) ? form.godownLocation : null);

        // Calculate plannedMaterialTesting and plannedTallyEntry
        const plannedMaterialTesting = await calculatePlannedTime("material-testing");
        const plannedTallyEntry = await calculatePlannedTime("receipt-in-tally");

        // Serial Generation no longer waits on Material Testing/QC resolution — its planned
        // date is (re)calculated here, from Material Received's own timestamp, so it reflects
        // when the lift actually became eligible for Serial Generation instead of the lift's
        // original creation time at Follow-Up Vendor.
        const plannedSerialGen = await calculatePlannedTime("serial-generation");

        // A. Insert into material-received table
        const { error: insertError } = await supabase
          .from("pfms_material-received")
          .insert({
            id: randomUUID(),
            liftNo: liftNo,
            invoiceType: form.invoiceType || "independent",
            invoiceNumber: form.invoiceNumber,
            invoiceDate: form.invoiceDate ? getLocalTimestamp(form.invoiceDate) : now,
            receivedQty: parseFloat(form.receivedQty) || 0,
            receivedItemImage: form.receivedItemImage || null,
            billAttachment: form.billAttachment || null,
            qcRequired: form.qcRequirement || "no",
            extraFreight: parseFloat(form.extraFreight) || null,
            hydraAmt: parseFloat(form.paymentAmountHydra) || null,
            labourAmt: parseFloat(form.paymentAmountLabour) || null,
            hamaliAmt: parseFloat(form.paymentAmountHamali) || null,
            damagedQty: parseFloat(form.damagedQty) || null,
            damageReason: form.damageReason || null,
            damageImage: form.damageImage || null,
            plannedMaterialTesting: plannedMaterialTesting,
            plannedTallyEntry: plannedTallyEntry,
            productExpiry: form.productClaim || null,
            productExpiryDate: form.productExpiry ? getLocalTimestamp(form.productExpiry) : null,
            warranty: form.warrantyClaim || null,
            warrantyDuration: parseInt(form.duration) || null,
            warrantyExpiry: form.warrantyExpiry ? getLocalTimestamp(form.warrantyExpiry) : null,
            godownLocation: godown,
            timestamp: now,
            createdAt: now,
            updatedAt: now
          });

        if (insertError) throw insertError;

        // Push the recalculated plannedSerialGen onto the lift row so Serial Generation's
        // pending list (which reads lift.plannedSerialGen) reflects the Material Received time.
        const { error: liftUpdateError } = await supabase
          .from("pfms_lift")
          .update({ plannedSerialGen: plannedSerialGen, updatedAt: now })
          .eq("liftNo", liftNo);
        if (liftUpdateError) throw liftUpdateError;

        // Clean up any leftover incomplete/orphan records for this liftNo in downstream tables
        const { error: delTestingError } = await supabase
          .from("pfms_material-testing")
          .delete()
          .eq("liftNo", liftNo);
        if (delTestingError) throw delTestingError;

        const { error: delPaymentError } = await supabase
          .from("pfms_vendor-payment-details")
          .delete()
          .eq("liftNo", liftNo);
        if (delPaymentError) throw delPaymentError;

        const { error: delDamageError } = await supabase
          .from("pfms_damaged-record")
          .delete()
          .eq("liftNo", liftNo);
        if (delDamageError) throw delDamageError;

        // Clean up any leftover QC-resolution ledger / repair-process rows for this liftNo
        await supabase.from("pfms_lift_qc_resolution").delete().eq("liftNo", liftNo);
        await supabase.from("pfms_repair_process").delete().eq("liftNo", liftNo);

        const receivedQtyVal = parseFloat(form.receivedQty) || 0;

        // Populate initial record in material-testing table if QC is required
        if (form.qcRequirement === "yes") {
          const { error: testingError } = await supabase
            .from("pfms_material-testing")
            .insert({
              id: randomUUID(),
              timestamp: now,
              liftNo: liftNo,
              pendingQty: receivedQtyVal,
              approvedQty: 0,
              rejectedQty: 0,
              qcBy: null,
              qcDate: null,
              workingCondition: null,
              remarks: null,
              createdAt: now,
              updatedAt: now
            });

          if (testingError) throw testingError;

          // QC required: create the qty-resolution ledger row. Serial Generation / Receipt in
          // Tally will stay locked for this lift until Material Testing (and, if applicable,
          // Repair Process) fully resolve pendingQcQty/repairPendingQty to 0.
          const { error: ledgerError } = await supabase
            .from("pfms_lift_qc_resolution")
            .insert({
              id: randomUUID(),
              liftNo: liftNo,
              receivedQty: receivedQtyVal,
              pendingQcQty: receivedQtyVal,
              passedQty: 0,
              repairPendingQty: 0,
              repairedQty: 0,
              repairFailedQty: 0,
              isFullyResolved: false,
              createdAt: now,
              updatedAt: now
            });

          if (ledgerError) throw ledgerError;
        }
        // QC not required: no ledger row is created — Serial Generation / Receipt in Tally
        // treat the absence of a ledger row as "unlocked immediately" (unchanged behavior).

        // Populate initial record in vendor-payment-details table
        const { data: liftData, error: liftFetchError } = await supabase
          .from("pfms_lift")
          .select(`
            indentNo,
            indent:"pfms_indent_generation"!inner (
              negotiation:pfms_negotiation (
                selectedVendorName
              ),
              update3Vendors:"pfms_update-3-vendors" (
                vendor1Name, vendor1Terms,
                vendor2Name, vendor2Terms,
                vendor3Name, vendor3Terms
              ),
              poEntry:"pfms_po-entry" (
                totalWithTax
              )
            )
          `)
          .eq("liftNo", liftNo)
          .maybeSingle() as any;

        if (liftFetchError) throw liftFetchError;

        const indent = liftData?.indent || {};
        const negotiation = Array.isArray(indent.negotiation) ? (indent.negotiation[0] || {}) : (indent.negotiation || {});
        const poEntry = Array.isArray(indent.poEntry) ? (indent.poEntry[0] || {}) : (indent.poEntry || {});
        const update3Vendors = Array.isArray(indent.update3Vendors) ? (indent.update3Vendors[0] || {}) : (indent.update3Vendors || {});

        const selectedVendorName = negotiation.selectedVendorName;
        const totalAmount = poEntry.totalWithTax || 0;

        let selectedTerms = null;
        if (selectedVendorName && update3Vendors) {
          if (selectedVendorName === update3Vendors.vendor1Name) selectedTerms = update3Vendors.vendor1Terms;
          else if (selectedVendorName === update3Vendors.vendor2Name) selectedTerms = update3Vendors.vendor2Terms;
          else if (selectedVendorName === update3Vendors.vendor3Name) selectedTerms = update3Vendors.vendor3Terms;
        }

        const invDate = form.invoiceDate ? new Date(form.invoiceDate) : new Date();
        let creditDays = 0;
        if (selectedTerms) {
          const digits = selectedTerms.match(/\d+/);
          if (digits) {
            creditDays = parseInt(digits[0], 10);
          }
        }
        const dueDate = new Date(invDate.getTime() + creditDays * 24 * 60 * 60 * 1000);

        const { error: paymentInitError } = await supabase
          .from("pfms_vendor-payment-details")
          .insert({
            id: randomUUID(),
            timestamp: now,
            liftNo: liftNo,
            totalAmount: parseFloat(totalAmount) || 0,
            paidAmount: 0,
            dueDate: getLocalTimestamp(dueDate),
            createdAt: now,
            updatedAt: now
          });

        if (paymentInitError) throw paymentInitError;

        // B. If damagedQty > 0, insert into damaged-record table
        if (parseFloat(form.damagedQty) > 0) {
          const { error: damageError } = await supabase
            .from("pfms_damaged-record")
            .insert({
              id: randomUUID(),
              liftNo: liftNo,
              timestamp: now,
              createdAt: now,
              updatedAt: now
            });

          if (damageError) throw damageError;
        }

        // C. If pkgAmount or pkgGST is updated, write to po-entry
        if (form.pkgAmount !== undefined && form.pkgAmount !== null && form.pkgAmount !== "") {
          // Fetch indentNo from lift
          const { data: liftData } = await supabase
            .from("pfms_lift")
            .select("indentNo")
            .eq("liftNo", liftNo)
            .maybeSingle();

          if (liftData?.indentNo) {
            const { error: poError } = await supabase
              .from("pfms_po-entry")
              .update({
                pkgAmount: parseFloat(form.pkgAmount) || 0,
                pkgGST: form.pkgGST || null,
                updatedAt: now
              })
              .eq("indentNo", liftData.indentNo);

            if (poError) throw poError;
          }
        }

        movements.push({ liftNo, godown });
      }

      // Book the IN in IMS right away (best-effort — IMS's own Sync picks up
      // anything that doesn't get through; it's idempotent per lift).
      await Promise.all(movements.map((m) => pushToIms("pfms-receipt", { liftNo: m.liftNo, locationCode: m.godown })));

      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });

  } catch (error: any) {
    console.error("Error in material-received POST:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
