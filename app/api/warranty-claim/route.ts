import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";
import { canViewPurchaserRecord } from "@/lib/utils";

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function mapPendingRow(r: any) {
  return {
    id: r.id,
    data: {
      indentNo: r.indentNo || "",
      liftNo: r.liftNo || "",
      serialCode: r.serialCode || "",
      serialNo: r.serialNo || "",
      vendorName: r.vendorName || "-",
      itemName: r.itemName || "-",
      invoiceDate: r.invoiceDate || "",
      invoiceNo: r.invoiceNo || "",
      invoiceCopy: r.invoiceCopy || "",
      warrantyEnd: r.warrantyEnd || "",
      planned: r.planned || "",
      actual: null,
      purchaser: r.purchaser || null,
      warehouseLocation: r.warehouseLocation || "",
    },
  };
}

function mapClaimRow(r: any) {
  return {
    id: r.id,
    data: {
      timestamp: r.timestamp,
      indentNo: r.indentNo || "",
      liftNo: r.liftNo || "",
      serialCode: r.serialCode || "",
      serialNo: r.serialNo || "",
      qty: 1,
      invoiceNo: r.invoiceNo || "",
      issueDescription: r.issueDescription || "",
      invoiceCopy: r.invoiceCopy || "",
      photoVideo: r.photoVideo || "",
      claimType: r.claimType || "",
      status: r.status || "Pending",
      claimedBy: r.claimedBy || "",
      plannedClosure: r.plannedClosure || "",
      closureDate: r.closureDate || "",
      remarks: r.remarks || "",
      vendorName: r.vendorName || "-",
      itemName: r.itemName || "-",
      warrantyEnd: r.warrantyEnd || "",
      invoiceDate: r.invoiceDate || "",
      planned: r.planned || "",
      actual: r.actual || "",
      purchaser: r.purchaser || null,
      warehouseLocation: r.warehouseLocation || "",
    },
  };
}

// Server-paginated via pfms_warranty_claim_counts / pfms_warranty_claim_pending_page /
// pfms_warranty_claim_claims_page RPCs (replaces 16+ sequential PostgREST fetches).
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const rawTab = searchParams.get("tab") || "pending";
    const tab =
      rawTab === "closurePending"
        ? "closurePending"
        : rawTab === "history"
          ? "history"
          : "pending";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(searchParams.get("pageSize") || "25", 10) || 25));
    const search = (searchParams.get("search") || "").trim();
    const escapedSearch = search ? escapeLike(search) : "";
    const expiringOnly = searchParams.get("expiringOnly") === "true";
    const locationFilter = searchParams.get("location") || "All";
    const sortDesc = searchParams.get("sort") === "desc";
    const role = searchParams.get("role");
    const records = searchParams.get("records") || "ALL";
    const offset = (page - 1) * pageSize;

    const countsPromise = supabase.rpc("pfms_warranty_claim_counts", {
      p_role: role,
      p_access: records,
      p_location: locationFilter,
      p_search: escapedSearch || null,
      p_expiring_only: expiringOnly,
    });

    const pagePromise =
      tab === "pending"
        ? supabase.rpc("pfms_warranty_claim_pending_page", {
            p_role: role,
            p_access: records,
            p_location: locationFilter,
            p_search: escapedSearch || null,
            p_expiring_only: expiringOnly,
            p_sort_desc: sortDesc,
            p_limit: pageSize,
            p_offset: offset,
          })
        : supabase.rpc("pfms_warranty_claim_claims_page", {
            p_status: tab === "closurePending" ? "pending" : "closure",
            p_role: role,
            p_access: records,
            p_location: locationFilter,
            p_search: escapedSearch || null,
            p_sort_desc: sortDesc,
            p_limit: pageSize,
            p_offset: offset,
          });

    const [countsRes, pageRes] = await Promise.all([countsPromise, pagePromise]);
    if (countsRes.error) throw countsRes.error;
    if (pageRes.error) throw pageRes.error;

    const c = Array.isArray(countsRes.data) ? countsRes.data[0] : countsRes.data;
    const pendingCount = Number(c?.pending_count || 0);
    const closurePendingCount = Number(c?.closure_pending_count || 0);
    const historyCount = Number(c?.history_count || 0);

    const mapper = tab === "pending" ? mapPendingRow : mapClaimRow;
    const rows = (pageRes.data || [])
      .map(mapper)
      .filter((row: any) => canViewPurchaserRecord(row.data.purchaser, records, role));

    const totalCount =
      tab === "pending"
        ? pendingCount
        : tab === "closurePending"
          ? closurePendingCount
          : historyCount;

    return NextResponse.json({
      success: true,
      data: rows,
      totalCount,
      pendingCount,
      closurePendingCount,
      historyCount,
    });
  } catch (error: any) {
    console.error("Error in warranty-claim GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action } = body;

    const now = getLocalTimestamp();

    if (action === "fileClaim") {
      const {
        serialNo,
        invoiceNo,
        invoiceCopy,
        issueDescription,
        photoVideo,
        claimType,
        claimedBy
      } = body;

      if (!serialNo || !issueDescription || !claimType) {
        return NextResponse.json({ success: false, error: "Missing required fields" }, { status: 400 });
      }

      // Calculate planned time for warranty-claim closure
      const plannedClosure = await calculatePlannedTime("warranty-claim");

      const { error: insertError } = await supabase
        .from("pfms_warranty-claim")
        .insert({
          id: randomUUID(),
          timestamp: now,
          serialNo,
          invoiceNo,
          invoiceCopy,
          issueDescription,
          photoVideo,
          claimType,
          status: "Pending",
          claimedBy,
          plannedClosure,
          createdAt: now,
          updatedAt: now
        });

      if (insertError) throw insertError;

      return NextResponse.json({ success: true });

    } else if (action === "closeClaim") {
      const { claimId, closureDate, remarks } = body;

      if (!claimId || !closureDate) {
        return NextResponse.json({ success: false, error: "Missing claimId or closureDate" }, { status: 400 });
      }

      const { error: updateError } = await supabase
        .from("pfms_warranty-claim")
        .update({
          status: "Closure",
          closureDate: getLocalTimestamp(closureDate),
          remarks: remarks || null,
          updatedAt: now
        })
        .eq("id", claimId);

      if (updateError) throw updateError;

      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });

  } catch (error: any) {
    console.error("Error in warranty-claim POST:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
