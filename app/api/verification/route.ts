import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";

// Pending/History rows, counts, search and location all come from SQL RPCs —
// see sql-queries/2026-12-23_verification-rpc-pagination.sql.
export async function GET(request: NextRequest) {
  try {
    const { searchParams: params } = new URL(request.url);
    const tab = params.get("tab") === "history" ? "completed" : "pending";
    const page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(params.get("pageSize") || "25", 10) || 25));
    const role = params.get("role") || "";
    const search = (params.get("search") || "").trim().replace(/[\\%_]/g, "\\$&");
    const filterParams = {
      p_role: role,
      p_access: role.toUpperCase() === "ADMIN" ? "ALL" : (params.get("records") || "ALL").trim().toUpperCase(),
      p_location: params.get("location") || "All",
      p_search: search || null,
    };

    const [countsRes, pageRes] = await Promise.all([
      supabase.rpc("pfms_verification_counts", filterParams).single(),
      supabase.rpc("pfms_verification_page", {
        ...filterParams,
        p_tab: tab,
        p_limit: pageSize,
        p_offset: (page - 1) * pageSize,
      }),
    ]);
    if (countsRes.error) throw countsRes.error;
    if (pageRes.error) throw pageRes.error;

    const pendingCount = Number((countsRes.data as any)?.pending_count) || 0;
    const historyCount = Number((countsRes.data as any)?.history_count) || 0;
    const data = ((pageRes.data as any[]) || []).map((row) => ({ id: row.id, status: row.status, data: row }));

    return NextResponse.json({
      success: true,
      data,
      totalCount: tab === "pending" ? pendingCount : historyCount,
      pendingCount,
      historyCount,
    });
  } catch (error: any) {
    console.error("Error in verification GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

const isYmd = (v: any) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { records } = body;

    if (!records || !Array.isArray(records) || records.length === 0) {
      return NextResponse.json({ success: false, error: "No records to verify" }, { status: 400 });
    }
    if (
      records.some((r: any) => !r?.liftNo || !String(r?.checkedBy || "").trim() || !isYmd(r?.verificationDate)) ||
      new Set(records.map((r: any) => r.verificationDate)).size > 1
    ) {
      return NextResponse.json(
        { success: false, error: "Each record needs liftNo, checkedBy and the same verificationDate (YYYY-MM-DD)" },
        { status: 400 }
      );
    }

    const now = getLocalTimestamp();

    // Batch insert accounts verification entries (shape is read by the vendor-payment stage)
    const inserts = records.map((rec: any) => ({
      id: randomUUID(),
      timestamp: now,
      liftNo: rec.liftNo,
      verifiedCheckedBy: String(rec.checkedBy).trim(),
      // Local midnight of the picked day; a bare YYYY-MM-DD would parse as UTC midnight.
      verificationDate: getLocalTimestamp(`${rec.verificationDate}T00:00:00`),
      remarks: rec.remarks || null,
      createdAt: now,
      updatedAt: now
    }));

    const { error: insertError } = await supabase
      .from("pfms_accounts-verification")
      .insert(inserts);

    if (insertError) {
      if (insertError.code === "23505") {
        return NextResponse.json(
          { success: false, error: "Some selected lifts were already verified. Refresh and try again." },
          { status: 409 }
        );
      }
      throw insertError;
    }

    // One submit shares one verification date, so one planned date and one update cover every lift.
    // Same-day verification plans from "now" (old behaviour); a back-dated one from that day's midnight.
    const vDate = records[0].verificationDate;
    const plannedDate = await calculatePlannedTime("vendor-payments", now.startsWith(vDate) ? new Date() : new Date(`${vDate}T00:00:00`));
    const { error: updateError } = await supabase
      .from("pfms_vendor-payment-details")
      .update({ plannedDate, updatedAt: now })
      .in("liftNo", records.map((r: any) => r.liftNo));
    if (updateError) throw updateError;

    return NextResponse.json({ success: true });

  } catch (error: any) {
    console.error("Error in verification POST:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
