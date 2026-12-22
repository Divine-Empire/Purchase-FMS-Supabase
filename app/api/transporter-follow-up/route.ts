import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

// Shared filter params for both RPCs so tab badges and rows always agree.
// See sql-queries/2026-12-21_transporter-follow-up-rpc-pagination.sql.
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
  return {
    id: row.id,
    status: row.status,
    data: {
      indentNumber: row.indentNumber || "",
      liftNo: row.liftNo || "",
      vendorName: row.vendorName || "-",
      poNumber: row.poNumber || "-",
      itemName: row.itemName || "",
      liftingQty: row.liftingQty ?? 0,
      transporterName: row.transporterName || "",
      vehicleNo: row.vehicleNo || "",
      contactNo: row.contactNo || "",
      freightAmt: row.freightAmt ?? "",
      plannedDate: row.plannedDate || null,
      expectedDeliveryDate: row.expectedDeliveryDate || null,
      lastFollowUpDate: row.lastFollowUpDate || null,
      nextFollowUpDate: row.nextFollowUpDate || null,
      actualDate: row.actualDate || null,
      remarks: row.remarks || "",
      totalFollowUps: row.totalFollowUps ?? 0,
      lrNo: row.lrNo || "",
      lrCopy: row.lrCopy || "",
      purchaser: row.purchaser || null,
      warehouseLocation: row.warehouseLocation || "",
    },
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

    const { data: countsRow, error: countsError } = await supabase
      .rpc("pfms_transporter_follow_up_counts", feedParams)
      .single();
    if (countsError) throw countsError;

    const pendingCount = Number((countsRow as any)?.pending_count) || 0;
    const historyCount = Number((countsRow as any)?.history_count) || 0;

    if (params.get("counts") === "true") {
      return NextResponse.json({ success: true, pendingCount, historyCount });
    }

    const { data: rows, error } = await supabase.rpc("pfms_transporter_follow_up_page", {
      ...feedParams,
      p_tab: tab,
      p_sort_desc: indentFilter === "decreasing",
      p_limit: isExport ? 10000 : pageSize,
      p_offset: isExport ? 0 : (page - 1) * pageSize,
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
    console.error("Error in transporter-follow-up GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { status, remarks, expectedDate, expectedDelivery, records } = body;

    if (!records || records.length === 0) {
      return NextResponse.json({ success: false, error: "No records to process" }, { status: 400 });
    }

    const now = getLocalTimestamp();
    const normalizedStatus = status === "Received" ? "received" : "intransit";

    for (const record of records) {
      const liftNo = record.data.liftNo;

      let totalFollowUps = 0;
      if (normalizedStatus === "intransit") {
        const { data: currentRecord } = await supabase
          .from("pfms_transporter-follow-up")
          .select("totalFollowUps")
          .eq("liftNo", liftNo)
          .maybeSingle();

        totalFollowUps = (currentRecord?.totalFollowUps || 0) + 1;
      }

      if (normalizedStatus === "intransit") {
        const { error: updateError } = await supabase
          .from("pfms_transporter-follow-up")
          .update({
            status: "intransit",
            nextFollowUpDate: expectedDate ? getLocalTimestamp(expectedDate) : null,
            expectedDeliveryDate: expectedDelivery ? getLocalTimestamp(expectedDelivery) : null,
            remarks: remarks || null,
            lastFollowUpDate: now,
            totalFollowUps,
            updatedAt: now,
          })
          .eq("liftNo", liftNo);

        if (updateError) throw updateError;

        const { error: liftUpdateError } = await supabase
          .from("pfms_lift")
          .update({
            plannedTransporterFlwUp: expectedDate ? getLocalTimestamp(expectedDate) : null,
            updatedAt: now,
          })
          .eq("liftNo", liftNo);

        if (liftUpdateError) throw liftUpdateError;
      } else {
        const { error: updateError } = await supabase
          .from("pfms_transporter-follow-up")
          .update({
            status: "received",
            remarks: remarks || null,
            lastFollowUpDate: now,
            updatedAt: now,
          })
          .eq("liftNo", liftNo);

        if (updateError) throw updateError;

        const { data: liftData } = await supabase
          .from("pfms_lift")
          .select("freightAmount")
          .eq("liftNo", liftNo)
          .maybeSingle();
        const freightAmount = liftData?.freightAmount || 0;

        const plannedDate = await calculatePlannedTime("freight-payments");

        const { data: existing } = await supabase
          .from("pfms_freight-payment-details")
          .select("id")
          .eq("liftNo", liftNo)
          .maybeSingle();

        if (existing) {
          const { error: fUpdateError } = await supabase
            .from("pfms_freight-payment-details")
            .update({
              totalAmount: parseFloat(freightAmount) || 0,
              plannedDate,
              updatedAt: now,
            })
            .eq("liftNo", liftNo);
          if (fUpdateError) throw fUpdateError;
        } else {
          const { error: fInsertError } = await supabase
            .from("pfms_freight-payment-details")
            .insert({
              id: randomUUID(),
              timestamp: now,
              liftNo,
              totalAmount: parseFloat(freightAmount) || 0,
              paidAmount: 0,
              plannedDate,
              createdAt: now,
              updatedAt: now,
            });
          if (fInsertError) throw fInsertError;
        }
      }
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Error in transporter-follow-up POST:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
