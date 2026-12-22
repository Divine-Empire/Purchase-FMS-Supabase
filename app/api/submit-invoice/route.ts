import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";

// Pending/History rows, counts, search and location all come from SQL RPCs —
// see sql-queries/2026-12-22_submit-invoice-rpc-pagination.sql.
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
      supabase.rpc("pfms_submit_invoice_counts", filterParams).single(),
      supabase.rpc("pfms_submit_invoice_page", {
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
    console.error("Error in submit-invoice GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { records } = body;

    if (!records || !Array.isArray(records) || records.length === 0) {
      return NextResponse.json({ success: false, error: "No records to submit" }, { status: 400 });
    }
    if (records.some((r: any) => !r?.liftNo || !["Yes", "No"].includes(r?.handoverBy) || !r?.invoiceSubmissionDate)) {
      return NextResponse.json(
        { success: false, error: "Each record needs liftNo, handoverBy (Yes/No) and invoiceSubmissionDate" },
        { status: 400 }
      );
    }

    const now = getLocalTimestamp();

    // Calculate planned time for acc-verification
    const plannedVerification = await calculatePlannedTime("acc-verification");

    // Batch insert invoice submissions (shape is read by app/api/verification/route.ts)
    const inserts = records.map((rec: any) => ({
      id: randomUUID(),
      timestamp: now,
      liftNo: rec.liftNo,
      handoverBy: rec.handoverBy,
      invoiceSubmissionDate: getLocalTimestamp(rec.invoiceSubmissionDate),
      plannedVerification: plannedVerification,
      createdAt: now,
      updatedAt: now
    }));

    const { error: insertError } = await supabase
      .from("pfms_submit-invoice")
      .insert(inserts);

    if (insertError) {
      if (insertError.code === "23505") {
        return NextResponse.json(
          { success: false, error: "Some selected lifts were already submitted. Refresh and try again." },
          { status: 409 }
        );
      }
      throw insertError;
    }

    return NextResponse.json({ success: true });

  } catch (error: any) {
    console.error("Error in submit-invoice POST:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
