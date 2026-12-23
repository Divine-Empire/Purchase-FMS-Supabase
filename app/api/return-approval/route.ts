import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { getLocalTimestamp } from "@/app/api/helper/plannedCalculator";

// Pending/History rows (one per purchase-return), counts, search and location come from SQL RPCs —
// see sql-queries/2026-12-23_return-approval-rpc-pagination.sql.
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
      supabase.rpc("pfms_return_approval_counts", filterParams).single(),
      supabase.rpc("pfms_return_approval_page", {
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
    console.error("Error in return-approval GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

const bad = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status });

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const { returnIds, dnNumber, remarks, returnImage, approvalDate } = body || {};

    if (!Array.isArray(returnIds) || returnIds.length === 0 || returnIds.some((id: any) => typeof id !== "string" || !id.trim())) {
      return bad("returnIds must be a non-empty list of return ids");
    }
    const ids: string[] = Array.from(new Set(returnIds.map((id: string) => id.trim())));
    const dn = typeof dnNumber === "string" ? dnNumber.trim() : "";
    if (!dn) return bad("Debit Note / DN No. is required");
    if (typeof returnImage !== "string" || !returnImage.trim()) return bad("Return image is required");
    // Date-only local YYYY-MM-DD; a real calendar date (rejects 2026-02-30).
    const parsed = typeof approvalDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(approvalDate)
      ? new Date(`${approvalDate}T00:00:00Z`) : null;
    if (!parsed || isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== approvalDate) {
      return bad("approvalDate must be YYYY-MM-DD");
    }

    const { data: targetReturns, error: targetError } = await supabase
      .from("pfms_purchase-return").select("id, liftNo").in("id", ids);
    if (targetError) throw targetError;
    if (!targetReturns || targetReturns.length !== ids.length) return bad("Return not found", 404);

    const { data: alreadyApproved, error: approvedError } = await supabase
      .from("pfms_return-approval").select("returnId").in("returnId", ids);
    if (approvedError) throw approvedError;
    if (alreadyApproved && alreadyApproved.length > 0) {
      return bad("Already approved. Refresh and try again.", 409);
    }

    const now = getLocalTimestamp();
    const insertData = targetReturns.map((r: any) => ({
      id: randomUUID(),
      timestamp: now,
      liftNo: r.liftNo,
      returnId: r.id,
      dnNumber: dn,
      remarks: remarks || null,
      returnImage: returnImage.trim(),
      approvalDate, // date-only → stored as local midnight, no server-TZ shift
      createdAt: now,
      updatedAt: now
    }));

    const { error: insertError } = await supabase.from("pfms_return-approval").insert(insertData);
    if (insertError) {
      // Concurrent approval of the same return hits the unique returnId index.
      if (insertError.code === "23505") return bad("Already approved. Refresh and try again.", 409);
      throw insertError;
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Error in return-approval POST:", error);
    return NextResponse.json({ success: false, error: error.message || "Approval failed" }, { status: 500 });
  }
}
