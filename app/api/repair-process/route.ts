import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";

/**
 * Repair Process stage — picks up the portion of Material Testing's rejected qty where
 * rejectType === "Repair" (Exchange/Return rejects skip this stage and go straight to
 * Purchase Return, unchanged). A pfms_repair_process row only exists for a lift once
 * Material Testing has fully resolved AND some qty was routed to repair
 * (see pfms_lift_qc_resolution.repairPendingQty, synced from app/api/material-testing).
 *
 * Multi-round: each POST adds to running repairedQty/failedQty totals until the ledger's
 * repairPendingQty hits 0. At that point the lift is released (isFullyResolved + releasedAt)
 * and any failedQty is routed to Purchase Return (plannedPurchaseReturns, source "Repair Failed").
 * Rows/counts and the submit live in SQL — see sql-queries/2026-12-23_repair-process-rpc-pagination.sql.
 */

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
      supabase.rpc("pfms_repair_process_counts", filterParams).single(),
      supabase.rpc("pfms_repair_process_page", {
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
    console.error("Error in repair-process GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// SQLSTATEs raised by pfms_repair_process_submit.
const RPC_STATUS: Record<string, number> = { RP400: 400, RP404: 404, RP409: 409 };

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const { liftNo, repairDate, repairBy, repairedQty, failedQty, remarks, images } = body || {};
    const bad = (error: string) => NextResponse.json({ success: false, error }, { status: 400 });

    if (!liftNo || typeof liftNo !== "string") return bad("Missing liftNo");
    const repaired = Number(repairedQty ?? 0);
    const failed = Number(failedQty ?? 0);
    if (!Number.isFinite(repaired) || !Number.isFinite(failed)) return bad("Repaired and failed qty must be numbers");
    if (images != null && (!Array.isArray(images) || images.some((u) => typeof u !== "string"))) {
      return bad("images must be an array of URLs");
    }
    if (repairDate && (!/^\d{4}-\d{2}-\d{2}$/.test(String(repairDate)) || isNaN(Date.parse(repairDate)))) return bad("repairDate must be YYYY-MM-DD");

    // TS owns the TAT calendar; the RPC only applies it when the last round leaves failed qty.
    const plannedPurchaseReturns = await calculatePlannedTime("purchase-return");

    const { data, error } = await supabase.rpc("pfms_repair_process_submit", {
      p_lift_no: liftNo,
      p_repaired_qty: repaired,
      p_failed_qty: failed,
      p_repair_date: repairDate ? getLocalTimestamp(repairDate) : null,
      p_repair_by: typeof repairBy === "string" ? repairBy : null,
      p_remarks: typeof remarks === "string" ? remarks : null,
      p_images: images || [],
      p_planned_purchase_returns: plannedPurchaseReturns,
      p_now: getLocalTimestamp(),
    });
    if (error) {
      const status = RPC_STATUS[error.code];
      if (status) return NextResponse.json({ success: false, error: error.message }, { status });
      throw error;
    }

    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    console.error("Error in repair-process POST:", error);
    return NextResponse.json({ success: false, error: error.message || "Submission failed" }, { status: 500 });
  }
}
