import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";
import { resolveGodown, pushToIms } from "@/lib/ims-sync";

const RETURN_STATUSES = ["Debit Note", "Replaced (DN)"];

// Pending (one row per Material Testing / Repair Process source) and History rows, counts,
// search and location all come from SQL RPCs — see sql-queries/2026-12-23_purchase-return-rpc-pagination.sql.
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
      supabase.rpc("pfms_purchase_return_counts", filterParams).single(),
      supabase.rpc("pfms_purchase_return_page", {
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
    console.error("Error in purchase-return GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

const bad = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status });

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return bad("Invalid request body");
    const {
      liftNo,
      returnedQty,
      returnRate,
      returnReason,
      returnStatus,
      returnItemImage,
      creditNoteImage,
      returnDate,
      sourceId,
      username,
      godownLocation,
      serialNumbers,
    } = body;

    if (typeof liftNo !== "string" || !liftNo || typeof sourceId !== "string" || !sourceId) {
      return bad("Missing liftNo or sourceId");
    }
    const qty = Number(returnedQty);
    const rate = Number(returnRate);
    if (!Number.isInteger(qty) || qty <= 0) return bad("Return qty must be a whole number above 0");
    if (returnRate === "" || returnRate === null || !Number.isFinite(rate) || rate < 0) return bad("Return rate must be 0 or more");
    if (typeof returnReason !== "string" || !returnReason.trim()) return bad("Return reason is required");
    if (!RETURN_STATUSES.includes(returnStatus)) return bad(`Status must be one of: ${RETURN_STATUSES.join(", ")}`);
    if (typeof returnDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(returnDate) || isNaN(Date.parse(returnDate))) {
      return bad("Return date must be YYYY-MM-DD");
    }
    if (serialNumbers != null && !Array.isArray(serialNumbers)) return bad("serialNumbers must be a list");

    // Re-check server-side that the source is still pending, belongs to this lift, and covers the qty.
    const { data: source, error: sourceError } = await supabase
      .rpc("pfms_purchase_return_rows", { p_role: "ADMIN" })
      .eq("id", sourceId)
      .eq("status", "pending")
      .maybeSingle();
    if (sourceError) throw sourceError;
    if (!source) return bad("This return is no longer pending (already returned, cancelled or not found). Refresh and try again.", 409);
    if ((source as any).liftNo !== liftNo) return bad("Source does not belong to this lift");
    if (qty > Number((source as any).rejectedQty)) return bad(`Return qty cannot exceed ${(source as any).rejectedQty}`);

    // Picked serials: no duplicates, each a still-returnable unit of this lift, and exactly as
    // many as are returned whenever the lift has returnable serials (same rule as the form) —
    // otherwise IMS would take the wrong units (or the wrong number of them) out of stock.
    const pickedSerials: string[] = Array.from(new Set((serialNumbers || []).map((s: any) => String(s).trim()).filter(Boolean)));
    if (pickedSerials.length !== (serialNumbers || []).length) return bad("Duplicate or blank serial numbers selected");
    const { data: returnable, error: serialError } = await supabase.rpc("pfms_purchase_return_returnable_serials", { p_lift_no: liftNo });
    if (serialError) throw serialError;
    const returnableSet = new Set((returnable as string[]) || []);
    if (pickedSerials.some((s) => !returnableSet.has(s))) return bad("A selected serial is not a returnable unit of this lift");
    if (returnableSet.size > 0 && pickedSerials.length !== qty) {
      return bad(`Select exactly ${qty} serial number(s) — ${pickedSerials.length} selected`);
    }

    // The returning user's own godown wins (re-read from their profile).
    const godown = await resolveGodown(username, godownLocation);

    const now = getLocalTimestamp();
    // Same-day return keeps the time of day (for delay); a back-dated one is that date.
    const actDate = now.startsWith(returnDate) ? now : getLocalTimestamp(returnDate);

    const plannedReturnApproval = await calculatePlannedTime("return-approval");

    // `source`/`sourceId` identify which batch this is (a lift can have an independent
    // "Direct QC Reject" batch and, later, a separate "Repair Failed" batch).
    const returnId = randomUUID();
    const { error: insertError } = await supabase
      .from("pfms_purchase-return")
      .insert({
        id: returnId,
        timestamp: actDate,
        liftNo,
        returnedQty: qty,
        returnRate: rate,
        returnAmount: Math.round(qty * rate * 100) / 100,
        returnReason: returnReason.trim(),
        returnStatus,
        returnItemImage: returnItemImage || null,
        creditNoteImage: creditNoteImage || null,
        plannedReturnApproval,
        source: (source as any).source,
        sourceId,
        godownLocation: godown,
        serialNumbers: pickedSerials.length > 0 ? pickedSerials : null,
        createdAt: now,
        updatedAt: now,
      });

    if (insertError) {
      if (insertError.code === "23505") return bad("This return was already processed. Refresh and try again.", 409);
      throw insertError;
    }

    // Take the returned units out of IMS stock right away (best-effort; IMS's
    // own Sync picks it up otherwise, and is idempotent per return).
    await pushToIms("pfms-return", { returnId });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Error in purchase-return POST:", error);
    return NextResponse.json({ success: false, error: error.message || "Submission failed" }, { status: 500 });
  }
}
