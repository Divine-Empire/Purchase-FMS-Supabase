import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { getLocalTimestamp } from "@/app/api/helper/plannedCalculator";

export async function GET() {
  try {
    const { data: cancellations, error } = await supabase
      .from("pfms_order-cancellation")
      .select("*")
      .order("timestamp", { ascending: false });

    if (error) throw error;

    // Look up purchaser per indent (no FK relation exists between
    // pfms_order-cancellation and pfms_indent_generation, so fetch separately).
    const indentNos = Array.from(new Set((cancellations || []).map((c: any) => c.indentNo).filter(Boolean)));
    const purchaserMap: Record<string, string | null> = {};
    const warehouseLocationMap: Record<string, string> = {};
    if (indentNos.length > 0) {
      const { data: indentRows } = await supabase
        .from("pfms_indent_generation")
        .select("indentNo, purchaser, warehouseLocation")
        .in("indentNo", indentNos);
      for (const row of indentRows || []) {
        purchaserMap[row.indentNo] = row.purchaser || null;
        warehouseLocationMap[row.indentNo] = row.warehouseLocation || "";
      }
    }

    const mappedData = (cancellations || []).map((row: any) => ({
      id: row.id,
      timestamp: row.timestamp,
      indentNo: row.indentNo,
      liftNo: row.liftNo || null,
      poNumber: row.poNumber || "—",
      itemName: row.itemName,
      cancelStage: row.cancelStage,
      cancelReason: row.cancelReason,
      qty: row.qty,
      purchaser: purchaserMap[row.indentNo] || null,
      warehouseLocation: warehouseLocationMap[row.indentNo] || ""
    }));

    return NextResponse.json({ success: true, data: mappedData });
  } catch (error: any) {
    console.error("Error fetching order cancellations:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { indentNo, liftNo, poNumber, itemName, cancelStage, cancelReason, qty } = body;

    if (!indentNo || !itemName || !cancelStage || !cancelReason || qty === undefined) {
      return NextResponse.json(
        { success: false, error: "Missing required fields for cancellation" },
        { status: 400 }
      );
    }

    const now = getLocalTimestamp();

    const insertData = {
      id: randomUUID(),
      timestamp: now,
      indentNo,
      liftNo: liftNo || null,
      poNumber: poNumber || null,
      itemName,
      cancelStage,
      cancelReason,
      qty: parseFloat(qty),
      createdAt: now,
      updatedAt: now
    };

    const { error: insertError } = await supabase
      .from("pfms_order-cancellation")
      .insert([insertData]);

    if (insertError) throw insertError;

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Error inserting order cancellation:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
