import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";

// OTP -> live status of the PFMS indents its orders were allocated to at PO Entry.
// Body: { indentNos: string[] }. Server-to-server only: needs x-api-key = PFMS_LINK_KEY (fails closed).
// pfms_indent_generation.current_stage stops at procurement, so the stage is derived
// from the stage tables instead: cancellation > rejection > received > lifted > PO > approved.
export async function POST(request: NextRequest) {
  const key = process.env.PFMS_LINK_KEY;
  if (!key || request.headers.get("x-api-key") !== key) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { indentNos } = (await request.json()) as { indentNos?: string[] };
    const nos = Array.from(new Set((indentNos || []).filter((n) => typeof n === "string" && n))).slice(0, 500);
    if (nos.length === 0) return NextResponse.json({ success: true, data: {} });

    const [approvals, pos, cancels, lifts] = await Promise.all([
      supabase.from("pfms_indent-approval").select("indentNo, status, approvedQty").in("indentNo", nos),
      supabase.from("pfms_po-entry").select("indentNo, poNumber").in("indentNo", nos),
      supabase.from("pfms_order-cancellation").select("indentNo").in("indentNo", nos),
      supabase.from("pfms_lift").select("indentNo, liftNo, liftingQty").in("indentNo", nos),
    ]);
    for (const r of [approvals, pos, cancels, lifts]) if (r.error) throw r.error;

    const liftNos = (lifts.data || []).map((l: any) => l.liftNo).filter(Boolean);
    const received = liftNos.length
      ? await supabase.from("pfms_material-received").select("liftNo, receivedQty").in("liftNo", liftNos)
      : { data: [], error: null };
    if (received.error) throw received.error;

    const sumBy = (rows: any[], key: string, val: string) => {
      const m = new Map<string, number>();
      for (const r of rows) m.set(r[key], (m.get(r[key]) || 0) + (Number(r[val]) || 0));
      return m;
    };
    const receivedByLift = sumBy(received.data || [], "liftNo", "receivedQty");
    const liftedByIndent = sumBy(lifts.data || [], "indentNo", "liftingQty");
    const receivedByIndent = new Map<string, number>();
    for (const l of lifts.data || []) receivedByIndent.set(l.indentNo, (receivedByIndent.get(l.indentNo) || 0) + (receivedByLift.get(l.liftNo) || 0));
    const approvalBy = new Map((approvals.data || []).map((a: any) => [a.indentNo, a]));
    const poBy = new Map((pos.data || []).map((p: any) => [p.indentNo, p.poNumber]));
    const cancelled = new Set((cancels.data || []).map((c: any) => c.indentNo));

    const data: Record<string, { stage: string; approvedQty: number | null; liftedQty: number; receivedQty: number; poNumber: string | null }> = {};
    for (const n of nos) {
      const a: any = approvalBy.get(n);
      const lifted = liftedByIndent.get(n) || 0;
      const rec = receivedByIndent.get(n) || 0;
      const stage = cancelled.has(n)
        ? "Cancelled"
        : a?.status === "rejected"
        ? "Rejected"
        : rec > 0
        ? "Material Received"
        : lifted > 0
        ? "Lifted (in transit)"
        : poBy.has(n)
        ? "PO Done"
        : a
        ? "Approved"
        : "Indent Raised";
      data[n] = { stage, approvedQty: a ? Number(a.approvedQty) || 0 : null, liftedQty: lifted, receivedQty: rec, poNumber: poBy.get(n) || null };
    }
    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    console.error("otp-status error:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
