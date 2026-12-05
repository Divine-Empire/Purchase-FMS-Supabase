import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { ltoSupabase } from "@/utils/supabase/lto-server";
import { setItemCommonFields } from "@/utils/supabase/lto-item-common";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";
import { generateItemCode } from "@/app/api/helper/itemCodeGenerator";

// Short-lived in-memory cache for this stage's raw fetch (indents + cancellations) —
// same pattern as app/api/dashboard/route.ts. Every navigation back to this page, or
// every poll, re-ran the full paginated indent+approval fetch; a 45s TTL means bursts
// of GETs within that window (same warm instance) reuse the already-fetched data
// instead of re-querying Supabase. Only the raw rows are cached, not a per-request
// computed result — statusFilter is applied fresh each time against the cached rows.
// Cleared on any successful write below so a user's own change is reflected
// immediately on their next load, instead of waiting out the TTL.
const INDENT_APPROVAL_CACHE_TTL_MS = 45_000;
let indentApprovalRawCache: { indents: any[]; cancelledNos: Set<string>; expiresAt: number } | null = null;

async function fetchRawIndentApprovalData() {
  // Fetch all indents and join with indent-approval. Paginated in 1000-row pages —
  // pfms_indent_generation already exceeds PostgREST's default 1000-row cap, so an
  // unpaginated select here was silently dropping the oldest indents (same bypass
  // pattern as app/api/dashboard/route.ts).
  const indents: any[] = [];
  {
    let page = 0;
    const pageSize = 1000;
    let hasMore = true;
    while (hasMore) {
      const { data: pageIndents, error } = await supabase
        .from("pfms_indent_generation")
        .select("*, approval:pfms_indent-approval(*)")
        .order("timestamp", { ascending: false })
        .range(page * pageSize, (page + 1) * pageSize - 1);

      if (error) throw error;
      if (!pageIndents || pageIndents.length === 0) {
        hasMore = false;
      } else {
        indents.push(...pageIndents);
        hasMore = pageIndents.length === pageSize;
        page++;
      }
    }
  }

  // Fetch cancellations
  const { data: cancelledList } = await supabase
    .from("pfms_order-cancellation")
    .select("indentNo");
  const cancelledNos = new Set((cancelledList || []).map((c: any) => c.indentNo));

  return { indents, cancelledNos };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const statusFilter = (searchParams.get("status") || searchParams.get("statusFilter") || "all").toLowerCase();

    let raw: { indents: any[]; cancelledNos: Set<string> };
    if (indentApprovalRawCache && indentApprovalRawCache.expiresAt > Date.now()) {
      raw = indentApprovalRawCache;
    } else {
      raw = await fetchRawIndentApprovalData();
      indentApprovalRawCache = { ...raw, expiresAt: Date.now() + INDENT_APPROVAL_CACHE_TTL_MS };
    }
    const { indents, cancelledNos } = raw;

    const mappedData = indents
      .map((row: any) => {
        const approvalArray = row.approval;
        const hasApproval = Array.isArray(approvalArray) ? approvalArray.length > 0 : !!approvalArray;
        const approvalData = hasApproval ? (Array.isArray(approvalArray) ? approvalArray[0] : approvalArray) : {};

        const status = hasApproval ? "completed" : "pending";

        return {
          id: `${row.indentNo}-${row.id}`,
          dbId: row.id,
          rowIndex: null, // Not needed for Supabase
          stage: 2,
          status: status,
          createdAt: row.timestamp,
          history: [],
          data: {
            indentNumber: row.indentNo,
            timestamp: row.timestamp,
            createdBy: row.createdBy,
            category: row.category,
            itemName: row.itemName,
            quantity: row.quantity, // Original requested quantity
            warehouseLocation: row.warehouseLocation,
            itemCode: row.itemCode,
            leadTime: row.leadTime,
            plannedDate: row.plannedIndentApproval, // plannedIndentApproval from generation
            actualDate: hasApproval ? approvalData.timestamp : null, // timestamp from approval
            delay: null, // Delay can be calculated dynamically or left null
            status: hasApproval ? (approvalData.status || "approved") : "pending",
            approvedQty: hasApproval ? approvalData.approvedQty : null,
            vendorType: hasApproval ? approvalData.vendorType : null,
            remarks: hasApproval ? approvalData.remarks : null,
            attachment: hasApproval ? approvalData.imgOptional : null,
            purchaser: row.purchaser || null
          }
        };
      })
      .filter((row: any) => {
        if (row.data.indentNumber?.startsWith("IN-DIR-") || row.data.category === "Direct") {
          return false;
        }
        if (row.status === "pending" && cancelledNos.has(row.data.indentNumber)) {
          return false;
        }
        if (row.status === "completed" && statusFilter !== "all") {
          return row.data.status?.toLowerCase() === statusFilter;
        }
        return true;
      });

    return NextResponse.json({ success: true, data: mappedData });
  } catch (error: any) {
    console.error("Error fetching approvals:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action } = body;

    // Edit an already-completed indent-approval record (admin-only, from the History tab).
    // Category/itemName/itemCode/warehouseLocation live on pfms_indent_generation and are
    // read live by every downstream stage — editing them here changes what those stages
    // display/group by retroactively. approvedQty lives on pfms_indent-approval and feeds
    // Follow-Up Vendor's "qty still pending to lift" math (approvedQty - totalLifted), so
    // changing it after lifting has started shifts that remaining-qty number going forward
    // (it does not rewrite already-created lifts/POs).
    if (action === "editHistory") {
      const { indentNo, category, itemName, itemCode, warehouseLocation, approvedQty } = body;

      if (!indentNo) {
        return NextResponse.json({ success: false, error: "Missing indentNo" }, { status: 400 });
      }

      const now = getLocalTimestamp();

      const { error: indentUpdateError } = await supabase
        .from("pfms_indent_generation")
        .update({
          category: category !== undefined ? category : undefined,
          itemName: itemName !== undefined ? itemName : undefined,
          itemCode: itemCode !== undefined ? itemCode : undefined,
          warehouseLocation: warehouseLocation !== undefined ? warehouseLocation : undefined,
          updatedAt: now,
        })
        .eq("indentNo", indentNo);

      if (indentUpdateError) throw indentUpdateError;

      if (approvedQty !== undefined) {
        const { error: approvalUpdateError } = await supabase
          .from("pfms_indent-approval")
          .update({
            approvedQty: parseFloat(approvedQty) || 0,
            updatedAt: now,
          })
          .eq("indentNo", indentNo);

        if (approvalUpdateError) throw approvalUpdateError;
      }

      indentApprovalRawCache = null;
      return NextResponse.json({ success: true });
    }

    // Resolves a "New" item (one synced from Lead-To-Order/OTP/Service with just a name,
    // sitting in lto_items with a blank item_code) that's blocking approval of an indent
    // raised against it. The approver confirms/picks the Category and picks a Purchaser;
    // the Item Code is generated server-side (never typed in) from the category's prefix
    // (see app/api/helper/itemCodeGenerator.ts). This is the single gate where a brand-new
    // item actually gets a code + purchaser — lto_items itself never collects either.
    if (action === "resolveNewItem") {
      const { itemName, category, purchaser } = body;
      if (!itemName || !category || !purchaser) {
        return NextResponse.json({ success: false, error: "Missing itemName, category, or purchaser" }, { status: 400 });
      }

      const trimmedName = itemName.trim();
      const trimmedCategory = category.trim();
      const trimmedPurchaser = purchaser.trim();

      const { data: catalogItem, error: catalogFetchError } = await ltoSupabase
        .from("lto_items")
        .select("uuid, item_code")
        .ilike("item_name", trimmedName)
        .maybeSingle();
      if (catalogFetchError) throw catalogFetchError;
      if (!catalogItem) {
        return NextResponse.json({ success: false, error: `"${trimmedName}" not found in the item catalog` }, { status: 404 });
      }
      if (catalogItem.item_code && catalogItem.item_code.trim()) {
        // Already resolved (e.g. by someone else, or a concurrent submit) — nothing to do,
        // let the caller re-fetch and proceed to normal approval.
        return NextResponse.json({ success: true, itemCode: catalogItem.item_code.trim(), alreadyResolved: true });
      }

      const itemCode = await generateItemCode(trimmedCategory);
      const now = getLocalTimestamp();

      const { error: catalogUpdateError } = await ltoSupabase
        .from("lto_items")
        .update({
          item_code: itemCode,
          updated_at: new Date().toISOString(),
          updated_by: "pfms-indent-approval",
        })
        .eq("uuid", catalogItem.uuid);
      if (catalogUpdateError) throw catalogUpdateError;
      // Category / purchaser live on the item's common (shared by its sibling items).
      await setItemCommonFields(ltoSupabase, catalogItem.uuid, { category: trimmedCategory, purchaser: trimmedPurchaser }, "pfms-indent-approval");

      // Backfill every OTHER pending indent raised against this same item name that's still
      // unresolved (itemCode blank) — so two indents for the same new item never end up with
      // two different generated codes.
      const { data: updatedIndents, error: indentUpdateError } = await supabase
        .from("pfms_indent_generation")
        .update({
          category: trimmedCategory,
          itemCode,
          purchaser: trimmedPurchaser,
          updatedAt: now,
        })
        .ilike("itemName", trimmedName)
        .or("itemCode.is.null,itemCode.eq.")
        .select("indentNo");
      if (indentUpdateError) throw indentUpdateError;

      indentApprovalRawCache = null;
      return NextResponse.json({ success: true, itemCode, updatedCount: (updatedIndents || []).length });
    }

    if (action === "insertApproval") {
      const { recordsToSubmit, approvalData } = body;

      if (!recordsToSubmit || recordsToSubmit.length === 0) {
        return NextResponse.json({ success: false, error: "No records selected" }, { status: 400 });
      }

      // 1. Calculate planned time for update-3-vendors
      const now = getLocalTimestamp();
      const plannedUpdateVendors = await calculatePlannedTime("update-3-vendors");

      // 2. Prepare approval rows
      const approvalsToInsert = recordsToSubmit.map((record: any) => {
        const itemLineData = approvalData.lineData?.[record.id] || {};
        const finalStatus = itemLineData.status || approvalData.status || "approved";
        const finalQty = itemLineData.approvedQty !== undefined && itemLineData.approvedQty !== ""
          ? parseFloat(itemLineData.approvedQty) 
          : parseFloat(record.data.quantity);
        const finalVendorType = itemLineData.vendorType || approvalData.vendorType || "regular";

        return {
          id: randomUUID(),
          indentNo: record.data.indentNumber,
          status: finalStatus,
          approvedQty: finalQty,
          vendorType: finalVendorType,
          remarks: approvalData.remarks || null,
          imgOptional: approvalData.attachment || null,
          approvedBy: approvalData.approvedBy || "System",
          plannedUpdateVendors,
          timestamp: now,
          createdAt: now,
          updatedAt: now
        };
      });

      const { error: insertError } = await supabase
        .from("pfms_indent-approval")
        .insert(approvalsToInsert);

      if (insertError) throw insertError;

      // 3. Optional: Update status in indent-generation to approved/rejected if needed
      // (This is not strictly required since GET filters based on approval table presence,
      // but is good metadata consistency practice).
      for (const record of recordsToSubmit) {
        const itemLineData = approvalData.lineData?.[record.id] || {};
        const finalStatus = itemLineData.status || approvalData.status || "approved";

        await supabase
          .from("pfms_indent_generation")
          .update({
            status: finalStatus,
            updatedAt: now,
            current_stage: finalStatus === "approved" ? "Approved - In Procurement" : "Rejected"
          })
          .eq("indentNo", record.data.indentNumber);
      }

      indentApprovalRawCache = null;
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("Error in indent-approval API:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
