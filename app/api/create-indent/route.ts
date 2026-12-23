import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { ltoSupabase } from "@/utils/supabase/lto-server";
import { COMMON_FIELDS_EMBED, withCommonFields } from "@/utils/supabase/lto-item-common";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";

// Supabase/PostgREST caps an unbounded select at 1000 rows. lto_items already has 4900+
// rows, so any plain .select() below here only ever sees an arbitrary first page of it —
// see fetchAllRows in app/api/dropdowns/route.ts for the same pattern used there.
async function fetchAllRows(tableName: string, selectQuery: string, client: typeof supabase = supabase) {
  let allRows: any[] = [];
  let page = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await client
      .from(tableName)
      .select(selectQuery)
      .range(page * pageSize, (page + 1) * pageSize - 1);

    if (error) throw error;
    if (!data || data.length === 0) break;
    allRows.push(...data);
    if (data.length < pageSize) break;
    page++;
  }
  return allRows;
}

// Looks up each item's purchaser from the catalog (lto_items.purchaser, the shared item
// catalog — see utils/supabase/lto-server.ts) so it can be copied onto the indent row at
// creation time. Falls back to null when the item isn't in the catalog yet, or its
// purchaser hasn't been set there (e.g. it's still a "New"/blank-code item).
async function getPurchaserMap(itemNames: string[]): Promise<Record<string, string | null>> {
  const uniqueNames = Array.from(new Set(itemNames.filter(Boolean)));
  const map: Record<string, string | null> = {};
  if (uniqueNames.length === 0) return map;

  const { data: rows, error } = await ltoSupabase
    .from("lto_items")
    .select(`item_name, ${COMMON_FIELDS_EMBED}`)
    .in("item_name", uniqueNames);
  const data = (rows || []).map(withCommonFields);

  if (error) {
    console.error("Error fetching purchaser map:", error);
    return map;
  }

  for (const row of data || []) {
    const name = (row as any).item_name?.trim();
    if (name && !(name in map)) {
      map[name] = (row as any).purchaser?.trim() || null;
    }
  }
  return map;
}

// Item selection on Create Indent is restricted to Item Master entries (no inline "create
// new" anymore — see stage-pages/create-indent/create-indent-pending.tsx). This is the
// server-side half of that guarantee: reject any itemName/category combo that isn't
// actually registered in lto_items (category match is skipped when the catalog row's
// item_category is still blank — a "New" item synced in with just a name).
async function findUnregisteredItems(items: { itemName: string; category: string }[]): Promise<string[]> {
  const wanted = items
    .map((i) => ({ itemName: (i.itemName || "").trim(), category: (i.category || "").trim() }))
    .filter((i) => i.itemName);
  if (wanted.length === 0) return [];

  const data = (await fetchAllRows("lto_items", `item_name, ${COMMON_FIELDS_EMBED}`, ltoSupabase)).map(withCommonFields);

  const registeredByNameAndCategory = new Set(
    (data || []).map((r: any) => `${(r.item_name || "").trim().toLowerCase()}|${(r.item_category || "").trim().toLowerCase()}`)
  );
  const registeredByNameOnly = new Set(
    (data || []).map((r: any) => (r.item_name || "").trim().toLowerCase())
  );

  const missing: string[] = [];
  for (const w of wanted) {
    const key = `${w.itemName.toLowerCase()}|${w.category.toLowerCase()}`;
    // Exact name+category match, OR the catalog has this name with no category set yet
    // (still "New") — either way it's a real, already-created catalog entry.
    if (!registeredByNameAndCategory.has(key) && !registeredByNameOnly.has(w.itemName.toLowerCase())) {
      missing.push(`${w.itemName} (${w.category || "no category"})`);
    }
  }
  return missing;
}

// Builds the shared filter params for both pfms_create_indent_page and _counts — one place
// so the tab badge counts and the actual paginated rows can never disagree. See
// sql-queries/2026-12-20_create-indent-view-to-rpc.sql for the function definitions and
// sql-queries/STAGE_UI_PERFORMANCE_PATTERN.md for the pattern this follows (Serial Generation).
function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function feedFilterParams(params: URLSearchParams) {
  const search = (params.get("search") || "").trim();
  const location = params.get("location") || "All";
  const role = params.get("role") || "";
  const records = params.get("records") || "";
  const access = (records || "ALL").trim().toUpperCase();
  return {
    p_role: role,
    p_access: role.toUpperCase() === "ADMIN" ? "ALL" : access,
    p_location: location,
    p_search: search ? escapeLike(search) : null,
  };
}

function mapRpcRow(row: any) {
  return {
    id: `${row.indentNo}-${row.db_id}`,
    dbId: row.db_id,
    rowIndex: null,
    stage: 1,
    status: row.status,
    createdAt: row.created_at,
    history: row.has_approval ? [{ stage: 1, date: row.approval_timestamp || row.created_at, data: {} }] : [],
    data: {
      indentNumber: row.indentNo,
      createdAt: row.created_at,
      createdBy: row.createdBy,
      category: row.category,
      warehouseLocation: row.warehouseLocation,
      leadTime: row.leadTime,
      itemName: row.itemName,
      quantity: row.effective_quantity,
      itemCode: row.itemCode,
      uom: row.uom || "",
      status: row.effective_status,
      remarks: row.effective_remarks,
      attachment: row.effective_attachment,
      purchaser: row.purchaser || null,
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
      const { data: countsRow, error } = await supabase.rpc("pfms_create_indent_counts", feedParams).single();
      if (error) throw error;
      return NextResponse.json({
        success: true,
        pendingCount: (countsRow as any)?.pending_count || 0,
        historyCount: (countsRow as any)?.completed_count || 0,
      });
    }

    const { data: countsRow, error: countsError } = await supabase.rpc("pfms_create_indent_counts", feedParams).single();
    if (countsError) throw countsError;
    const totalCount = (tab === "pending" ? (countsRow as any)?.pending_count : (countsRow as any)?.completed_count) || 0;

    const { data: rows, error } = await supabase.rpc("pfms_create_indent_page", {
      ...feedParams,
      p_tab: tab,
      p_sort_desc: indentFilter === "decreasing",
      p_limit: pageSize,
      p_offset: (page - 1) * pageSize,
    });
    if (error) throw error;

    return NextResponse.json({
      success: true,
      data: (rows || []).map(mapRpcRow),
      totalCount,
      pendingCount: (countsRow as any)?.pending_count || 0,
      historyCount: (countsRow as any)?.completed_count || 0,
    });
  } catch (error: any) {
    console.error("Error fetching indents:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action } = body;

    // --- CASE 1: INSERT INDENT ---
    if (action === "insertIndent") {
      const { createdBy, warehouseLocation, leadTime, attachment, items, remarks } = body;

      if (!items || items.length === 0) {
        return NextResponse.json({ success: false, error: "No items provided" }, { status: 400 });
      }

      // Item selection on the Create Indent UI is restricted to Item Master entries (no
      // inline "create new" — see stage-pages/create-indent/create-indent-pending.tsx), so
      // this never actually fires for a manually-raised indent. It CAN fire for an
      // automated one (OTP's otp_indent_creation, via its lib/pfms.ts — OTP's own item
      // catalog, lto_items, is a separate source of truth from pfms_item_master). Those are
      // intentionally let through anyway rather than rejected: Stage 2 (Indent Approval)
      // now blocks approval on an unregistered item and lets the purchaser either add it to
      // Item Master or re-map the indent to the correct item there (see
      // app/api/indent-approval/route.ts's "editHistory" action and
      // stage-pages/indent-approval/indent-approval.tsx's Fix Item modal) — so a missing
      // catalog entry no longer has to silently swallow the whole indent before it's even
      // visible to anyone.
      const unregistered = await findUnregisteredItems(items);
      if (unregistered.length > 0) {
        console.warn("create-indent insertIndent: proceeding with unregistered item(s), flagged for Indent Approval to resolve:", unregistered);
      }

      // 1. Fetch next sequence indent number batch from Supabase sequence procedure
      const { data: generatedIds, error: seqError } = await supabase
        .rpc("pfms_generate_next_indent_no", { batch_size: items.length });

      if (seqError) {
        console.error("Sequence error:", seqError);
        throw new Error("Failed to generate Indent IDs: " + seqError.message);
      }

      // 2. Calculate planned time for indent-approval
      const plannedIndentApproval = await calculatePlannedTime("indent-approval");
      const now = getLocalTimestamp();

      // 2b. Look up each item's purchaser from the catalog (one indent-creation batch
      // can contain multiple items with different purchasers, e.g. IN-123A/B/C).
      const purchaserMap = await getPurchaserMap(items.map((item: any) => item.itemName));

      // 3. Prepare generation rows with generated UUIDs and required timestamps
      const rowsToInsert = items.map((item: any, idx: number) => ({
        id: randomUUID(),
        timestamp: now,
        createdAt: now,
        updatedAt: now,
        indentNo: generatedIds[idx],
        createdBy,
        category: item.category,
        itemName: item.itemName,
        quantity: item.quantity,
        warehouseLocation,
        itemCode: item.itemCode || null,
        leadTime: leadTime || null,
        uom: item.uom || null,
        attachment: attachment || null,
        // OTP sends "OTP Order: DO-xxxx" here: the only trail from a PFMS indent back to its order.
        remarks: remarks || null,
        status: "pending",
        plannedIndentApproval,
        purchaser: purchaserMap[item.itemName?.trim()] ?? null,
        current_stage: "Indent Raised"
      }));

      const { error: insertError } = await supabase
        .from("pfms_indent_generation")
        .insert(rowsToInsert);

      if (insertError) throw insertError;

      return NextResponse.json({ success: true, generatedIds });
    }

    // --- CASE 2: UPDATE INDENT ---
    if (action === "updateIndent") {
      const { id, createdBy, warehouseLocation, leadTime, category, itemName, quantity, uom, itemCode, attachment } = body;

      const unregistered = await findUnregisteredItems([{ itemName, category }]);
      if (unregistered.length > 0) {
        return NextResponse.json(
          { success: false, error: `Not in Item Master, ask an admin to add first: ${unregistered.join(", ")}` },
          { status: 400 }
        );
      }

      // Re-resolve the purchaser in case the item was changed during edit.
      const purchaserMap = await getPurchaserMap([itemName]);

      const { error: updateError } = await supabase
        .from("pfms_indent_generation")
        .update({
          createdBy,
          warehouseLocation,
          leadTime: leadTime || null,
          category,
          itemName,
          quantity,
          uom: uom || null,
          itemCode: itemCode || null,
          attachment: attachment || null,
          purchaser: purchaserMap[itemName?.trim()] ?? null,
          updatedAt: getLocalTimestamp()
        })
        .eq("id", id);

      if (updateError) throw updateError;

      return NextResponse.json({ success: true });
    }

    // NOTE: the old "saveNewItems" action (inline catalog creation from Create Indent) has
    // been removed on purpose — new items now only ever enter pfms_item_master through the
    // Master page's addItem/updateItem actions, which run the duplicate-name/code check.

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("Error in create-indent API:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
