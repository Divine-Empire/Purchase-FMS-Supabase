import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";
import { canViewPurchaserRecord } from "@/lib/utils";

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

const TABS = ["pending", "expired", "closurePending", "history"];

// One RPC (pfms_warranty_claim_page) returns all tab counts + one page of indent groups;
// page/pageSize count indents, not serial rows.
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const rawTab = searchParams.get("tab") || "pending";
    const tab = TABS.includes(rawTab) ? rawTab : "pending";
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

    const { data: d, error } = await supabase.rpc("pfms_warranty_claim_page", {
      p_tab: tab,
      p_role: role,
      p_access: records,
      p_location: locationFilter,
      p_search: escapedSearch || null,
      p_expiring_only: expiringOnly,
      p_sort_desc: sortDesc,
      p_limit: pageSize,
      p_offset: offset,
    });
    if (error) throw error;

    const rows = (d?.rows || [])
      .map((r: any) => ({ id: r.id, data: { ...r, qty: 1 } }))
      .filter((row: any) => canViewPurchaserRecord(row.data.purchaser, records, role));

    return NextResponse.json({
      success: true,
      data: rows,
      totalCount: Number(d?.groupCount || 0), // indent groups, drives pagination
      pendingCount: Number(d?.pendingCount || 0),
      expiredCount: Number(d?.expiredCount || 0),
      closurePendingCount: Number(d?.closurePendingCount || 0),
      historyCount: Number(d?.historyCount || 0),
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

      // Expired / no-date serials are view-only (same IST "today" as pfms_warranty_claim_rows).
      const { data: sn, error: snError } = await supabase
        .from("pfms_serial-number").select("warrantyExpiry").eq("serialNo", serialNo).maybeSingle();
      if (snError) throw snError;
      const todayIST = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      if (!sn?.warrantyExpiry || String(sn.warrantyExpiry).slice(0, 10) < todayIST) {
        return NextResponse.json({ success: false, error: "Warranty expired or end date not set for this serial" }, { status: 400 });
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
