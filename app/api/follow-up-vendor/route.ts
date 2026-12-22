import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

// Shared filter params for counts + both tab RPCs so badges and rows always agree.
// See sql-queries/2026-12-21_follow-up-vendor-rpc-pagination.sql.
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
    p_search: search ? escapeLike(search) : null,
  };
}

function mapIndentRecord(item: any) {
  return {
    id: item.indentNumber,
    rowIndex: null,
    stage: 6,
    status: "pending",
    createdAt: item.createdAt,
    history: [],
    data: {
      indentNumber: item.indentNumber,
      createdBy: item.createdBy || "",
      category: item.category || "",
      itemName: item.itemName || "",
      quantity: item.quantity,
      warehouseLocation: item.warehouseLocation || "",
      leadTime: item.leadTime ?? null,
      approvedBy: item.approvedBy || "Auto-Approved",
      approvedQty: item.approvedQty ?? item.quantity,
      vendorType: item.vendorType || "",
      indentRemarks: item.indentRemarks || "",
      img: item.img || "",
      selectedVendor: "vendor1",
      vendor1Rate: item.vendor1Rate ?? "",
      vendor1Terms: item.vendor1Terms || "",
      vendor1DeliveryDate: item.vendor1DeliveryDate || "",
      vendor1WarrantyType: item.vendor1WarrantyType || "",
      vendor1Attachment: item.vendor1Attachment || "",
      poNumber: item.poNumber || "",
      basicValue: item.basicValue ?? "",
      totalWithTax: item.totalWithTax ?? "",
      poCopy: item.poCopy || "",
      gst: item.gst || "",
      hsn: item.hsn || "",
      pkgAmount: item.pkgAmount ?? "",
      pkgGST: item.pkgGST || "",
      planned5: item.planned5 || "",
      actual5: item.actual5 || null,
      status: "pending",
      totalLifted: item.totalLifted ?? 0,
      pendingLifted: item.pendingLifted ?? 0,
      finalVendorName: item.finalVendorName || "",
      estimatedDate: item.estimatedDate || null,
      remarksFollowUp: item.remarksFollowUp || "",
      liftingData: {
        liftNumber: "",
        liftingQty: item.pendingLifted ?? 0,
        transporterName: "",
        vehicleNumber: "",
        contactNumber: "",
        lrNumber: "",
        dispatchDate: "",
        freightAmount: "",
        advanceAmount: "",
        paymentDate: "",
        biltyCopy: null,
      },
      purchaser: item.purchaser || null,
    },
  };
}

function mapPoGroup(row: any) {
  return {
    poKey: row.po_key,
    poNumber: row.po_number || "",
    vendorName: row.vendor_name || "-",
    indentCount: Number(row.indent_count) || 0,
    totalApprovedQty: Number(row.total_approved_qty) || 0,
    totalLiftedQty: Number(row.total_lifted_qty) || 0,
    totalPendingQty: Number(row.total_pending_qty) || 0,
    basicValueSum: Number(row.basic_value_sum) || 0,
    totalWithTaxSum: Number(row.total_with_tax_sum) || 0,
    poCopy: row.po_copy || "",
    plannedDate: row.planned_date || null,
    estimatedDate: row.estimated_date || null,
    hasMultiVendor: Boolean(row.has_multi_vendor),
    items: Array.isArray(row.items) ? row.items.map(mapIndentRecord) : [],
  };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams: params } = new URL(request.url);
    const tab = params.get("tab") === "history" ? "history" : "pending";
    const page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(params.get("pageSize") || "25", 10) || 25));
    const indentFilter = params.get("indentFilter") || "no_filter";
    const isExport = params.get("export") === "true";
    const feedParams = feedFilterParams(params);

    if (params.get("counts") === "true") {
      const { data: countsRow, error } = await supabase.rpc("pfms_follow_up_vendor_counts", feedParams).single();
      if (error) throw error;
      return NextResponse.json({
        success: true,
        pendingPoCount: Number((countsRow as any)?.pending_po_count) || 0,
        pendingIndentCount: Number((countsRow as any)?.pending_indent_count) || 0,
        historyCount: Number((countsRow as any)?.history_count) || 0,
      });
    }

    const { data: countsRow, error: countsError } = await supabase.rpc("pfms_follow_up_vendor_counts", feedParams).single();
    if (countsError) throw countsError;
    const pendingPoCount = Number((countsRow as any)?.pending_po_count) || 0;
    const pendingIndentCount = Number((countsRow as any)?.pending_indent_count) || 0;
    const historyCount = Number((countsRow as any)?.history_count) || 0;

    if (tab === "pending") {
      const { data: rows, error } = await supabase.rpc("pfms_follow_up_vendor_pending_pos", {
        ...feedParams,
        p_sort_desc: indentFilter === "decreasing",
        p_limit: isExport ? 10000 : pageSize,
        p_offset: isExport ? 0 : (page - 1) * pageSize,
      });
      if (error) throw error;
      const groups = (rows || []).map(mapPoGroup);

      return NextResponse.json({
        success: true,
        data: isExport ? groups.flatMap((g: any) => g.items) : groups,
        totalCount: pendingPoCount,
        pendingPoCount,
        pendingIndentCount,
        historyCount,
      });
    }

    const { data: rows, error } = await supabase.rpc("pfms_follow_up_vendor_history_page", {
      ...feedParams,
      p_sort_desc: indentFilter !== "increasing",
      p_limit: pageSize,
      p_offset: (page - 1) * pageSize,
    });
    if (error) throw error;

    return NextResponse.json({
      success: true,
      data: rows || [],
      totalCount: historyCount,
      pendingPoCount,
      pendingIndentCount,
      historyCount,
    });
  } catch (error: any) {
    console.error("Error in follow-up-vendor GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action } = body;

    // Edit an already-completed lift record (admin-only, from the History tab).
    // Qty Lifted needs no cascade write — pendingLifted is recomputed live on every GET
    // (see the "total_lifted" SUM in the RPC) — editing it here is automatically reflected.
    if (action === "editHistory") {
      const { liftNo, liftingQty, lrNo, biltyCopy, paymentStatus } = body;

      if (!liftNo) {
        return NextResponse.json({ success: false, error: "Missing liftNo" }, { status: 400 });
      }

      const editNow = getLocalTimestamp();
      const { error: editError } = await supabase
        .from("pfms_lift")
        .update({
          liftingQty: liftingQty !== undefined ? parseFloat(liftingQty) || 0 : undefined,
          lrNo: lrNo !== undefined ? lrNo : undefined,
          biltyCopy: biltyCopy !== undefined ? biltyCopy : undefined,
          paymentStatus: paymentStatus !== undefined ? paymentStatus : undefined,
          updatedAt: editNow,
        })
        .eq("liftNo", liftNo);

      if (editError) throw editError;
      return NextResponse.json({ success: true });
    }

    const { records } = body;

    if (!records || records.length === 0) {
      return NextResponse.json({ success: false, error: "No records provided" }, { status: 400 });
    }

    const now = getLocalTimestamp();

    if (action === "logFollowUp") {
      for (const item of records) {
        const indentNo = item.indentNumber || item.indentNo || item.recordId;
        const followUpDateVal = item.followUpDate ? getLocalTimestamp(item.followUpDate) : null;

        const { error: updateError } = await supabase
          .from("pfms_po-entry")
          .update({
            plannedFollowUpVendor: followUpDateVal,
            estimatedFollowUpVendor: followUpDateVal,
            remarksFollowUpVendor: item.remarks || null,
            updatedAt: now
          })
          .eq("indentNo", indentNo);

        if (updateError) throw updateError;
      }

      return NextResponse.json({ success: true });
    }

    if (action === "insertLift") {
      const { data: generatedLiftNos, error: seqError } = await supabase
        .rpc("pfms_generate_next_lift_nos", { batch_size: records.length });

      if (seqError) {
        console.error("Sequence error:", seqError);
        throw new Error("Failed to generate Lift IDs: " + seqError.message);
      }

      const liftsToInsert = [];
      const transporterFollowUpsToInsert = [];
      for (let i = 0; i < records.length; i++) {
        const record = records[i];
        const indentNo = record.indentNumber || record.indentNo || record.recordId;
        const lift = record.liftingData || {};

        const { data: poData } = await supabase
          .from("pfms_po-entry")
          .select("estimatedFollowUpVendor, remarksFollowUpVendor")
          .eq("indentNo", indentNo)
          .maybeSingle();

        const formFilledTime = new Date();

        const plannedTransporterFlwUp = await calculatePlannedTime("transporter-flw-up", formFilledTime);
        const plannedMaterialRcd = await calculatePlannedTime("material-received", formFilledTime);
        const plannedSerialGen = await calculatePlannedTime("serial-generation", formFilledTime);

        liftsToInsert.push({
          id: randomUUID(),
          liftNo: generatedLiftNos[i],
          indentNo: indentNo,
          liftingQty: parseFloat(lift.liftingQty) || 0,
          transporterName: lift.transporterName || null,
          vehicleNo: lift.vehicleNo || lift.vehicleNumber || null,
          contactNo: lift.contactNo || lift.contactNumber || null,
          lrNo: lift.lrNo || lift.lrNumber || null,
          dispatchDate: lift.dispatchDate ? getLocalTimestamp(lift.dispatchDate) : now,
          freightAmount: parseFloat(lift.freightAmount) || null,
          advanceAmount: parseFloat(lift.advanceAmount) || null,
          paymentDate: lift.paymentDate ? getLocalTimestamp(lift.paymentDate) : null,
          paymentStatus: lift.paymentStatus || null,
          biltyCopy: lift.biltyCopy || null,
          followUpDate: now,
          remarks: record.remarks || null,
          estimatedDate: poData?.estimatedFollowUpVendor || null,
          remarksFollowUp: poData?.remarksFollowUpVendor || null,
          plannedTransporterFlwUp,
          plannedMaterialRcd,
          plannedSerialGen,
          timestamp: now,
          createdAt: now,
          updatedAt: now
        });

        transporterFollowUpsToInsert.push({
          id: randomUUID(),
          timestamp: now,
          liftNo: generatedLiftNos[i],
          status: "intransit",
          expectedDeliveryDate: lift.expectedDeliveryDate ? getLocalTimestamp(lift.expectedDeliveryDate) : null,
          nextFollowUpDate: null,
          remarks: null,
          lastFollowUpDate: null,
          totalFollowUps: 0,
          createdAt: now,
          updatedAt: now
        });
      }

      const { error: insertError } = await supabase
        .from("pfms_lift")
        .insert(liftsToInsert);

      if (insertError) throw insertError;

      const { error: tfuError } = await supabase
        .from("pfms_transporter-follow-up")
        .insert(transporterFollowUpsToInsert);

      if (tfuError) throw tfuError;

      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });

  } catch (error: any) {
    console.error("Error in follow-up-vendor POST:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
