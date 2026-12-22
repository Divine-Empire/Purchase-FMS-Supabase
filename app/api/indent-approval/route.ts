import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { ltoSupabase } from "@/utils/supabase/lto-server";
import { setItemCommonFields } from "@/utils/supabase/lto-item-common";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";
import { generateItemCode } from "@/app/api/helper/itemCodeGenerator";

// Builds the shared filter params for both pfms_indent_approval_page and _counts — one place
// so the tab badge counts and the actual paginated rows can never disagree. See
// sql-queries/2026-12-21_indent-approval-rpc-pagination.sql for the function definitions and
// sql-queries/STAGE_UI_PERFORMANCE_PATTERN.md for the pattern this follows (Create Indent).
function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function feedFilterParams(params: URLSearchParams) {
  const search = (params.get("search") || "").trim();
  const location = params.get("location") || "All";
  const status = (params.get("statusFilter") || "all").toLowerCase();
  const role = params.get("role") || "";
  const records = params.get("records") || "";
  const access = (records || "ALL").trim().toUpperCase();
  return {
    p_role: role,
    p_access: role.toUpperCase() === "ADMIN" ? "ALL" : access,
    p_location: location,
    p_status: status,
    p_search: search ? escapeLike(search) : null,
  };
}

type CatalogItemStatus = {
  isRegistered: boolean;
  isNewItem: boolean;
  catalogCategory: string;
};

// Checks lto_items only for the item names on the CURRENT page (max 25-100 rows) so the
// Indent Approval page no longer has to download the entire 5k+ item catalog on mount.
async function lookupCatalogStatus(itemNames: string[]): Promise<Map<string, CatalogItemStatus>> {
  const uniqueNames = Array.from(new Set(itemNames.map((n) => (n || "").trim()).filter(Boolean)));
  const statusMap = new Map<string, CatalogItemStatus>();
  if (uniqueNames.length === 0) return statusMap;

  const variants = Array.from(new Set(uniqueNames.flatMap((n) => [n, n.toUpperCase(), n.toLowerCase()])));
  const { data: rows, error } = await ltoSupabase
    .from("lto_items")
    .select("item_name, item_code, lto_item_commons(item_category)")
    .in("item_name", variants);
  if (error) throw error;

  const recordRow = (r: any) => {
    const key = (r?.item_name || "").trim().toLowerCase();
    if (!key || statusMap.has(key)) return;
    const itemCode = (r.item_code || "").trim();
    const common = r.lto_item_commons || {};
    statusMap.set(key, {
      isRegistered: true,
      isNewItem: !itemCode,
      catalogCategory: (common.item_category || "").trim(),
    });
  };
  for (const r of rows || []) recordRow(r);

  // Fallback for rare mixed-case names that missed exact/upper/lower .in() matching.
  const missing = uniqueNames.filter((n) => !statusMap.has(n.toLowerCase()));
  if (missing.length > 0) {
    const fallbackResults = await Promise.all(
      missing.map((name) => {
        const escaped = name.replace(/[\\%_]/g, "\\$&");
        return ltoSupabase
          .from("lto_items")
          .select("item_name, item_code, lto_item_commons(item_category)")
          .ilike("item_name", escaped)
          .limit(1)
          .maybeSingle();
      })
    );
    for (const res of fallbackResults) {
      if (res.data) recordRow(res.data);
    }
  }

  return statusMap;
}

function mapRpcRow(row: any, catalogStatus?: Map<string, CatalogItemStatus>) {
  const statusEntry = catalogStatus?.get((row.itemName || "").trim().toLowerCase());
  return {
    id: `${row.indentNo}-${row.db_id}`,
    dbId: row.db_id,
    rowIndex: null,
    stage: 2,
    status: row.has_approval ? "completed" : "pending",
    createdAt: row.plannedDate,
    history: [],
    data: {
      indentNumber: row.indentNo,
      createdBy: row.createdBy,
      category: row.category,
      itemName: row.itemName,
      quantity: row.quantity,
      warehouseLocation: row.warehouseLocation,
      itemCode: row.itemCode,
      leadTime: row.leadTime,
      plannedDate: row.plannedDate,
      actualDate: row.actualDate,
      delay: null,
      status: row.status,
      approvedQty: row.approvedQty,
      vendorType: row.vendorType,
      remarks: row.remarks,
      attachment: row.attachment,
      purchaser: row.purchaser || null,
      isRegistered: catalogStatus ? Boolean(statusEntry?.isRegistered) : true,
      isNewItem: catalogStatus ? Boolean(statusEntry?.isNewItem) : false,
      catalogCategory: statusEntry?.catalogCategory || "",
    },
  };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams: params } = new URL(request.url);
    const tab = (params.get("tab") === "history" ? "completed" : params.get("tab")) || "pending";
    const page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
    const pageSize = Math.max(1, parseInt(params.get("pageSize") || "25", 10) || 25);
    const indentFilter = params.get("indentFilter") || "no_filter";
    const feedParams = feedFilterParams(params);

    if (params.get("counts") === "true") {
      const { data: countsRow, error } = await supabase.rpc("pfms_indent_approval_counts", feedParams).single();
      if (error) throw error;
      return NextResponse.json({
        success: true,
        pendingCount: (countsRow as any)?.pending_count || 0,
        historyCount: (countsRow as any)?.completed_count || 0,
      });
    }

    const { data: countsRow, error: countsError } = await supabase.rpc("pfms_indent_approval_counts", feedParams).single();
    if (countsError) throw countsError;
    const totalCount = (tab === "pending" ? (countsRow as any)?.pending_count : (countsRow as any)?.completed_count) || 0;

    const { data: rows, error } = await supabase.rpc("pfms_indent_approval_page", {
      ...feedParams,
      p_tab: tab,
      p_sort_desc: indentFilter === "decreasing",
      p_limit: pageSize,
      p_offset: (page - 1) * pageSize,
    });
    if (error) throw error;

    const catalogStatus = tab === "pending"
      ? await lookupCatalogStatus((rows || []).map((r: any) => r.itemName))
      : undefined;

    return NextResponse.json({
      success: true,
      data: (rows || []).map((r: any) => mapRpcRow(r, catalogStatus)),
      totalCount,
      pendingCount: (countsRow as any)?.pending_count || 0,
      historyCount: (countsRow as any)?.completed_count || 0,
    });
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

      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("Error in indent-approval API:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
