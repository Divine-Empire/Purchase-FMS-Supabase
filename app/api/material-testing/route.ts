import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { supabase } from "@/utils/supabase/server";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";
import { canViewPurchaserRecord } from "@/lib/utils";

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function mapRpcRow(r: any) {
  return {
    id: r.id,
    rowIndex: r.liftNo,
    status: r.status,
    data: {
      indentNumber: r.indentNumber || "",
      liftNo: r.liftNo || "",
      category: r.category || "-",
      itemName: r.itemName || "-",
      quantity: r.receivedQty ?? "0",
      receivedQty: r.receivedQty ?? "0",
      warehouse: r.warehouse || "-",
      vendorName: r.vendorName || "-",
      poNumber: r.poNumber || "-",
      invoiceNumber: r.invoiceNumber || "-",
      invoiceDate: r.invoiceDate || "-",
      basicValue: r.basicValue ?? "-",
      totalWithTax: r.totalWithTax ?? "-",
      plan7: r.plan7 || "",
      actual7: r.actual7 || "",
      qcDate: r.qcDate || "",
      qcBy: r.qcBy || "",
      approvedQty: r.approvedQty || 0,
      rejectedQty: r.rejectedQty || 0,
      rejectedRepairQty: r.rejectedRepairQty || 0,
      rejectedReturnQty: r.rejectedReturnQty || 0,
      totalApproved: r.approvedQty || 0,
      totalRejected: r.rejectedQty || 0,
      pendingQty: r.pendingQty ?? 0,
      damageQty: r.damageQty ?? "0",
      damageReason: r.damageReason || "-",
      damageImage: r.damageImage || "",
      workingCondition: r.workingCondition || "",
      checklist: (r.checklist || []).join(", "),
      serialNo: (r.serialNumbers || []).join(", "),
      image: (r.images || []).join(" , "),
      rejectType: r.rejectType || "",
      partName: r.partName || "",
      remarks: r.remarks || "",
      purchaser: r.purchaser || null,
    },
  };
}

// Server-paginated via pfms_material_testing_page / pfms_material_testing_counts RPCs.
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const tabParam = searchParams.get("tab") === "history" ? "history" : "pending";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(searchParams.get("pageSize") || "25", 10) || 25));
    const search = (searchParams.get("search") || "").trim();
    const escapedSearch = search ? escapeLike(search) : "";
    const location = searchParams.get("location") || "All";
    const role = searchParams.get("role");
    const records = searchParams.get("records") || "ALL";

    const [countsRes, pageRes] = await Promise.all([
      supabase.rpc("pfms_material_testing_counts", {
        p_role: role,
        p_access: records,
        p_location: location,
        p_search: escapedSearch || null,
      }),
      supabase.rpc("pfms_material_testing_page", {
        p_tab: tabParam === "history" ? "completed" : "pending",
        p_role: role,
        p_access: records,
        p_location: location,
        p_search: escapedSearch || null,
        p_limit: pageSize,
        p_offset: (page - 1) * pageSize,
      }),
    ]);

    if (countsRes.error) throw countsRes.error;
    if (pageRes.error) throw pageRes.error;

    const countsRow = Array.isArray(countsRes.data) ? countsRes.data[0] : countsRes.data;
    const pendingCount = Number(countsRow?.pending_count || 0);
    const historyCount = Number(countsRow?.history_count || 0);
    const rows = (pageRes.data || [])
      .map(mapRpcRow)
      .filter((row: any) => canViewPurchaserRecord(row.data.purchaser, records, role));

    return NextResponse.json({
      success: true,
      data: rows,
      totalCount: tabParam === "history" ? historyCount : pendingCount,
      pendingCount,
      historyCount,
    });
  } catch (error: any) {
    console.error("Error in material-testing GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      liftNo,
      qcBy,
      qcDate,
      workingCondition,
      remarks,
      approvedQty,
      rejectedQty,
      checklistSelected,
      serialNumbers,
      images,
      rejectType,
      partName,
    } = body;

    if (!liftNo) {
      return NextResponse.json({ success: false, error: "Missing liftNo" }, { status: 400 });
    }

    // 1. Fetch current material-testing record
    const { data: currentTesting, error: fetchError } = await supabase
      .from("pfms_material-testing")
      .select("*")
      .eq("liftNo", liftNo)
      .maybeSingle();

    if (fetchError) throw fetchError;
    if (!currentTesting) {
      return NextResponse.json({ success: false, error: `Testing record not found for lift ${liftNo}` }, { status: 404 });
    }

    // 2. Fetch received quantity from material-received table
    const { data: receivedData, error: receivedError } = await supabase
      .from("pfms_material-received")
      .select("receivedQty")
      .eq("liftNo", liftNo)
      .maybeSingle();

    if (receivedError) throw receivedError;
    const receivedQty = receivedData?.receivedQty || 0;

    // 3. Compute new quantities
    const oldApproved = currentTesting.approvedQty || 0;
    const oldRejected = currentTesting.rejectedQty || 0;
    const oldRejectedRepairQty = currentTesting.rejectedRepairQty || 0;
    const oldRejectedReturnQty = currentTesting.rejectedReturnQty || 0;

    const roundRejectedQty = parseFloat(rejectedQty) || 0;
    const newApproved = oldApproved + (parseFloat(approvedQty) || 0);
    const newRejected = oldRejected + roundRejectedQty;
    const newPending = Math.max(0, receivedQty - (newApproved + newRejected));

    // Split this round's rejected qty by reject type, so a lift that gets rejected across
    // multiple QC rounds with different reject types (e.g. one round "Repair", another
    // "Return") still tracks each bucket's running total correctly.
    const isRepairReject = roundRejectedQty > 0 && (rejectType || "").trim() === "Repair";
    const newRejectedRepairQty = oldRejectedRepairQty + (isRepairReject ? roundRejectedQty : 0);
    const newRejectedReturnQty = oldRejectedReturnQty + (!isRepairReject ? roundRejectedQty : 0);

    // 4. Append to lists
    const newChecklist = Array.from(new Set([...(currentTesting.checklist || []), ...(checklistSelected || [])]));
    const newSerialNumbers = [...(currentTesting.serialNumbers || []), ...(serialNumbers || [])];
    const newImages = [...(currentTesting.images || []), ...(images || [])];

    const now = getLocalTimestamp();

    // 5. Determine planned purchase returns — only for the "Exchange/Return" bucket, and only
    // once testing is fully resolved for this lift. "Repair" rejects go to Repair Process
    // instead (handled via the pfms_lift_qc_resolution ledger below), not straight to Purchase Return.
    let plannedPurchaseReturns = currentTesting.plannedPurchaseReturns;
    if (newPending === 0 && newRejectedReturnQty > 0) {
      plannedPurchaseReturns = await calculatePlannedTime("purchase-return");
    }

    // 6. Update the testing record
    const { error: updateError } = await supabase
      .from("pfms_material-testing")
      .update({
        timestamp: now,
        qcBy: qcBy || currentTesting.qcBy,
        qcDate: qcDate ? getLocalTimestamp(qcDate) : (currentTesting.qcDate || now),
        workingCondition: workingCondition || currentTesting.workingCondition,
        remarks: remarks || currentTesting.remarks,
        pendingQty: newPending,
        approvedQty: newApproved,
        rejectedQty: newRejected,
        rejectedRepairQty: newRejectedRepairQty,
        rejectedReturnQty: newRejectedReturnQty,
        checklist: newChecklist,
        serialNumbers: newSerialNumbers,
        images: newImages,
        rejectType: rejectType || currentTesting.rejectType,
        partName: partName || currentTesting.partName,
        plannedPurchaseReturns,
        updatedAt: now,
      })
      .eq("liftNo", liftNo);

    if (updateError) throw updateError;

    // 7. Sync the qty-resolution ledger (only exists for lifts where QC was required).
    // Serial Generation / Receipt in Tally read this ledger to decide when the lift is
    // fully resolved and ready to be released.
    const { data: ledgerRow, error: ledgerFetchError } = await supabase
      .from("pfms_lift_qc_resolution")
      .select("*")
      .eq("liftNo", liftNo)
      .maybeSingle();
    if (ledgerFetchError) throw ledgerFetchError;

    if (ledgerRow) {
      const ledgerUpdate: any = {
        pendingQcQty: newPending,
        passedQty: newApproved,
        updatedAt: now,
      };

      if (newPending === 0) {
        // Testing is fully done for this lift — hand off whatever repair-bound qty remains
        // unresolved (accounting for any repair progress already made, if this fires again).
        const outstandingRepairQty = Math.max(
          0,
          newRejectedRepairQty - (ledgerRow.repairedQty || 0) - (ledgerRow.repairFailedQty || 0)
        );
        ledgerUpdate.repairPendingQty = outstandingRepairQty;

        const fullyResolved = outstandingRepairQty === 0;
        ledgerUpdate.isFullyResolved = fullyResolved;
        if (fullyResolved && !ledgerRow.releasedAt) {
          ledgerUpdate.releasedAt = now;
        }

        // If some qty needs repair, create the Repair Process record for this lift
        // (only once — subsequent testing rounds, if any, won't re-create it).
        if (outstandingRepairQty > 0) {
          const { data: existingRepair } = await supabase
            .from("pfms_repair_process")
            .select("id")
            .eq("liftNo", liftNo)
            .maybeSingle();

          if (!existingRepair) {
            const { error: repairInsertError } = await supabase
              .from("pfms_repair_process")
              .insert({
                id: randomUUID(),
                timestamp: now,
                liftNo: liftNo,
                repairedQty: 0,
                failedQty: 0,
                createdAt: now,
                updatedAt: now,
              });
            if (repairInsertError) throw repairInsertError;
          }
        }
      }

      const { error: ledgerUpdateError } = await supabase
        .from("pfms_lift_qc_resolution")
        .update(ledgerUpdate)
        .eq("liftNo", liftNo);
      if (ledgerUpdateError) throw ledgerUpdateError;
    }

    return NextResponse.json({ success: true });

  } catch (error: any) {
    console.error("Error in material-testing POST:", error);
    return NextResponse.json({ success: false, error: error.message || "Submission failed" }, { status: 500 });
  }
}
