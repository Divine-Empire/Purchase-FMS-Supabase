import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

// Shared filter params for both RPCs so tab badges and rows always agree.
// See sql-queries/2026-12-21_negotiation-rpc-pagination.sql.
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

function mapRpcRow(row: any) {
  const hasNegotiation = row.status === "completed";
  return {
    id: row.id,
    dbId: row.db_id,
    rowIndex: null,
    stage: 4,
    status: row.status,
    createdAt: row.createdAt,
    history: hasNegotiation ? [{ stage: 4, date: row.actual3 || row.createdAt, data: {} }] : [],
    data: {
      indentNumber: row.indentNumber,
      timestamp: row.timestamp,
      itemName: row.itemName || "",
      quantity: row.quantity ?? 0,
      planned3: row.planned3,
      actual3: row.actual3 || null,
      delay3: null,
      vendor1Name: row.vendor1Name || "",
      vendor1Rate: row.vendor1Rate ?? "",
      vendor1Terms: row.vendor1Terms || "",
      vendor1DeliveryDate: row.vendor1DeliveryDate || "",
      vendor1WarrantyType: row.vendor1WarrantyType || "",
      vendor1WarrantyFrom: row.vendor1WarrantyFrom || "",
      vendor1WarrantyTo: row.vendor1WarrantyTo || "",
      vendor1Attachment: row.vendor1Attachment || "",
      vendor2Name: row.vendor2Name || "",
      vendor2Rate: row.vendor2Rate ?? "",
      vendor2Terms: row.vendor2Terms || "",
      vendor2DeliveryDate: row.vendor2DeliveryDate || "",
      vendor2WarrantyType: row.vendor2WarrantyType || "",
      vendor2WarrantyFrom: row.vendor2WarrantyFrom || "",
      vendor2WarrantyTo: row.vendor2WarrantyTo || "",
      vendor2Attachment: row.vendor2Attachment || "",
      vendor3Name: row.vendor3Name || "",
      vendor3Rate: row.vendor3Rate ?? "",
      vendor3Terms: row.vendor3Terms || "",
      vendor3DeliveryDate: row.vendor3DeliveryDate || "",
      vendor3WarrantyType: row.vendor3WarrantyType || "",
      vendor3WarrantyFrom: row.vendor3WarrantyFrom || "",
      vendor3WarrantyTo: row.vendor3WarrantyTo || "",
      vendor3Attachment: row.vendor3Attachment || "",
      selectedVendor: row.selectedVendorName || "",
      selectedVendorName: row.selectedVendorName || "",
      finalApprovedBy: row.finalApprovedBy || "",
      negotiationRemarks: row.negotiationRemarks || "",
      purchaser: row.purchaser || null,
      warehouseLocation: row.warehouseLocation || "",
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
      .rpc("pfms_negotiation_counts", feedParams)
      .single();
    if (countsError) throw countsError;

    const pendingCount = Number((countsRow as any)?.pending_count) || 0;
    const historyCount = Number((countsRow as any)?.history_count) || 0;

    if (params.get("counts") === "true") {
      return NextResponse.json({ success: true, pendingCount, historyCount });
    }

    const { data: rows, error } = await supabase.rpc("pfms_negotiation_page", {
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
    console.error("Error fetching negotiations:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action } = body;

    if (action === "insertNegotiation") {
      const { idsToProcess, submissionData } = body;

      if (!idsToProcess || idsToProcess.length === 0) {
        return NextResponse.json({ success: false, error: "No records to process" }, { status: 400 });
      }

      const now = getLocalTimestamp();
      const plannedPOEntry = await calculatePlannedTime("po-entry");

      const negotiationsToInsert = idsToProcess.map((recordId: string) => {
        const recordIndentNo = recordId.length > 36 ? recordId.substring(0, recordId.length - 37) : recordId;
        return {
          id: randomUUID(),
          indentNo: recordIndentNo,
          selectedVendorName: submissionData.selectedVendorName,
          finalApprovedBy: submissionData.finalApprovedBy,
          negotiationRemarks: submissionData.negotiationRemarks || null,
          plannedPOEntry,
          timestamp: now,
          createdAt: now,
          updatedAt: now,
        };
      });

      const { error: insertError } = await supabase
        .from("pfms_negotiation")
        .insert(negotiationsToInsert);

      if (insertError) throw insertError;

      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("Error in negotiation API:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
