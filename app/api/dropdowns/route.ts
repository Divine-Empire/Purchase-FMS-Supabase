import { NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { ltoSupabase } from "@/utils/supabase/lto-server";
import { COMMON_FIELDS_EMBED, withCommonFields, setItemCommonFields, DuplicateCommonNameError } from "@/utils/supabase/lto-item-common";
import { randomUUID } from "crypto";
import { OFFICE_HOURS } from "@/app/api/helper/plannedCalculator";
import { generateItemCode } from "@/app/api/helper/itemCodeGenerator";

// Maps the "column" key used by the frontend (DROPDOWN_COLUMNS in dropdownsMaster.tsx)
// to the `category` value stored in the normalized pfms_dropdown (id, category, value) table.
const DROPDOWN_CATEGORIES = [
  "Created By",
  "Wharehouse",
  "UOM",
  "Payment Terms (Stage3)",
  "Approved By",
  "Transporter",
  "Purchaser",
  "Accounts",
  "Engineers",
  "Responsible Person",
  "QC-Checklist",
  "Reject Type (QC)",
] as const;

async function fetchAllRows(
  tableName: string,
  selectQuery: string,
  client: typeof supabase = supabase,
  applyFilter?: (query: any) => any
) {
  let allRows: any[] = [];
  let page = 0;
  const pageSize = 1000;
  while (true) {
    let query = client
      .from(tableName)
      .select(selectQuery)
      .range(page * pageSize, (page + 1) * pageSize - 1);
    if (applyFilter) query = applyFilter(query);
    const { data, error } = await query;

    if (error) throw error;
    if (!data || data.length === 0) break;
    allRows.push(...data);
    if (data.length < pageSize) break;
    page++;
  }
  return allRows;
}

// Single dropdown category's option list (pfms_dropdown filtered server-side), used by the
// Master page's per-sub-stage lazy fetch below — each sub-stage only needs one or two
// categories, not the full table scan the combined GET below does for all of them at once.
async function fetchDropdownCategoryOptions(category: string): Promise<string[]> {
  const rows = await fetchAllRows("pfms_dropdown", "value", supabase, (q) => q.eq("category", category));
  return Array.from(new Set(rows.map((r: any) => r.value?.trim()).filter(Boolean)));
}

/**
 * Server-side duplicate guard for lto_items, used by addItem/updateItem. lto_items is the
 * shared item catalog (Lead-To-Order/OTP/Service/PFMS all read it) — it already enforces a
 * DB-level UNIQUE constraint on item_name, but this check runs first to surface a friendly
 * error instead of a raw constraint-violation, and separately guards item_code (not
 * DB-constrained) since that still needs to stay unique for PFMS's code-driven workflows.
 * `excludeId` is passed on update so the row isn't compared to itself (lto_items uses a uuid
 * `uuid` primary key, not `id`).
 */
async function findItemDuplicate(
  itemName: string,
  itemCode: string | undefined,
  excludeId?: string
): Promise<string | null> {
  let nameQuery = ltoSupabase
    .from("lto_items")
    .select("uuid")
    .ilike("item_name", itemName)
    .limit(1);
  if (excludeId) nameQuery = nameQuery.neq("uuid", excludeId);
  const { data: nameMatch, error: nameError } = await nameQuery;
  if (nameError) throw nameError;
  if (nameMatch && nameMatch.length > 0) {
    return `Item "${itemName}" already exists.`;
  }

  // Item Code, if given, must be unique across all items.
  if (itemCode) {
    let codeQuery = ltoSupabase
      .from("lto_items")
      .select("uuid")
      .ilike("item_code", itemCode)
      .limit(1);
    if (excludeId) codeQuery = codeQuery.neq("uuid", excludeId);
    const { data: codeMatch, error: codeError } = await codeQuery;
    if (codeError) throw codeError;
    if (codeMatch && codeMatch.length > 0) {
      return `Item code "${itemCode}" is already assigned to another item.`;
    }
  }

  return null;
}

/**
 * Server-side duplicate guard for pfms_vendor-master, used by addVendor/updateVendor.
 * vendor_code is DB-generated (trigger, never user-supplied) so only vendor_name needs a
 * friendly pre-check here; the DB's own unique constraints (vendor_code, lower(vendor_name))
 * are still the final guarantee against a race.
 */
async function findVendorDuplicate(
  vendorName: string,
  excludeId?: string
): Promise<string | null> {
  let nameQuery = supabase
    .from("pfms_vendor-master")
    .select("id")
    .ilike("vendor_name", vendorName)
    .limit(1);
  if (excludeId) nameQuery = nameQuery.neq("id", excludeId);
  const { data: nameMatch, error: nameError } = await nameQuery;
  if (nameError) throw nameError;
  if (nameMatch && nameMatch.length > 0) {
    return `Vendor "${vendorName}" already exists.`;
  }

  return null;
}

const GST_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const CONTACT_PATTERN = /^\d{10}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Live "which Item/Vendor names on real records don't match anything in Master" report,
// used by the Master page's rename/remap tool. Computed on demand (not cached) so it always
// reflects the current state of pfms_indent_generation / pfms_negotiation / lto_items
// / pfms_vendor-master. Kept out of the main GET payload above since it's a heavier,
// multi-table scan that the normal dropdowns page load doesn't need.

async function buildMismatchReport() {
  // The four source tables are independent of each other, so fetch them all in parallel
  // instead of one after another — this is what was actually making the tool feel slow to
  // open (four sequential paginated round-trips instead of one wave of concurrent ones).
  const [items, vendors, indents, negotiations] = await Promise.all([
    fetchAllRows("lto_items", "item_name", ltoSupabase),
    fetchAllRows("pfms_vendor-master", "vendor_name"),
    fetchAllRows("pfms_indent_generation", "indentNo, itemName"),
    fetchAllRows("pfms_negotiation", "indentNo, selectedVendorName"),
  ]);

  const itemNameSet = new Set((items as any[]).map((r) => (r.item_name || "").trim()).filter(Boolean));
  const vendorNameSet = new Set((vendors as any[]).map((r) => (r.vendor_name || "").trim()).filter(Boolean));

  const vendorNameByIndent = new Map<string, string>();
  for (const n of negotiations as any[]) {
    if (n.selectedVendorName) vendorNameByIndent.set(n.indentNo, n.selectedVendorName);
  }

  const itemGroups = new Map<string, Set<string>>();
  const vendorGroups = new Map<string, Set<string>>();
  for (const ind of indents as any[]) {
    const itemName = (ind.itemName || "").trim();
    if (itemName && !itemNameSet.has(itemName)) {
      if (!itemGroups.has(itemName)) itemGroups.set(itemName, new Set());
      itemGroups.get(itemName)!.add(ind.indentNo);
    }
    const vendorName = (vendorNameByIndent.get(ind.indentNo) || "").trim();
    if (vendorName && !vendorNameSet.has(vendorName)) {
      if (!vendorGroups.has(vendorName)) vendorGroups.set(vendorName, new Set());
      vendorGroups.get(vendorName)!.add(ind.indentNo);
    }
  }

  const allUnmatchedItems = Array.from(itemGroups.entries())
    .map(([name, indentSet]) => ({ name, indentNos: Array.from(indentSet), count: indentSet.size }))
    .sort((a, b) => b.count - a.count);
  const allUnmatchedVendors = Array.from(vendorGroups.entries())
    .map(([name, indentSet]) => ({ name, indentNos: Array.from(indentSet), count: indentSet.size }))
    .sort((a, b) => b.count - a.count);

  // Every unmatched name goes back to the client, sorted by how many indents each one
  // affects (highest-impact first) so the most useful fixes are still at the top.
  return {
    unmatchedItems: allUnmatchedItems,
    totalUnmatchedItems: allUnmatchedItems.length,
    unmatchedVendors: allUnmatchedVendors,
    totalUnmatchedVendors: allUnmatchedVendors.length,
  };
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    if (searchParams.get("report") === "mismatches") {
      // The remap picker (Master > Items/Vendors "Fix Mismatched" tool) needs to search
      // across the WHOLE catalog, not just whatever page the Items tab currently has
      // loaded (see section="items" below, which is paginated) — so this still fetches
      // every item in one go. It's only requested when an admin opens that tool, not on
      // every Items tab load, so the full scan's cost is fine here.
      const [report, itemOptionRows] = await Promise.all([
        buildMismatchReport(),
        fetchAllRows("lto_items", `uuid, item_code, item_name, ${COMMON_FIELDS_EMBED}`, ltoSupabase),
      ]);
      const itemOptions = itemOptionRows.map(withCommonFields).map((r: any) => ({
        id: r.uuid,
        itemCode: (r.item_code || "").trim(),
        category: (r.item_category || "").trim(),
        itemName: (r.item_name || "").trim(),
      }));
      return NextResponse.json({ success: true, ...report, itemOptions });
    }

    // Preview-only: what code WOULD be generated for this category right now, so the Add
    // Item form can show it before the item is actually saved. Purely informational — the
    // real code is (re)computed and written atomically on submit (see addItem below), so
    // two people previewing the same category at once never get a stuck/duplicate reservation.
    const previewCategory = searchParams.get("previewItemCode");
    if (previewCategory) {
      const itemCode = await generateItemCode(previewCategory);
      return NextResponse.json({ success: true, itemCode });
    }

    // Preview-only: the vendor_code the DB trigger WOULD assign right now (reads the
    // sequence's own last_value, doesn't consume it) — same purpose as previewItemCode above.
    if (searchParams.get("previewVendorCode") !== null) {
      const { data: vendorCode, error } = await supabase.rpc("pfms_preview_next_vendor_code");
      if (error) throw error;
      return NextResponse.json({ success: true, vendorCode });
    }

    // Lightweight per-sub-stage payloads for the Master page's lazy fetching (see
    // stage-pages/master/dropdownsMaster.tsx fetchSection) — each only touches the table(s)
    // that sub-stage actually needs, instead of the full combined scan below. The no-`section`
    // request (every other stage page's existing call) keeps getting the full response as-is.
    const section = searchParams.get("section");

    if (section === "dropdowns") {
      const dropdownRows = await fetchAllRows("pfms_dropdown", "category, value");
      const optionsByCategory: Record<string, string[]> = {};
      for (const row of dropdownRows as any[]) {
        const cat = row.category?.trim();
        const val = row.value?.trim();
        if (!cat || !val) continue;
        if (!optionsByCategory[cat]) optionsByCategory[cat] = [];
        if (!optionsByCategory[cat].includes(val)) optionsByCategory[cat].push(val);
      }
      const getOptions = (category: string) => optionsByCategory[category] || [];
      return NextResponse.json({
        success: true,
        data: {
          createdByOptions: getOptions("Created By"),
          warehouseOptions: getOptions("Wharehouse"),
          uomOptions: getOptions("UOM"),
          paymentTermsOptions: getOptions("Payment Terms (Stage3)"),
          approvedByOptions: getOptions("Approved By"),
          transporterOptions: getOptions("Transporter"),
          purchaserOptions: getOptions("Purchaser"),
          accountsOptions: getOptions("Accounts"),
          engineersOptions: getOptions("Engineers"),
          responsiblePersonOptions: getOptions("Responsible Person"),
          qcChecklistOptions: getOptions("QC-Checklist"),
          rejectTypeQcOptions: getOptions("Reject Type (QC)"),
        },
      });
    }

    // Lean QC option lists for Material Testing (~0.5 kB) — replaces downloading ~1.96 MB.
    if (section === "material-testing-options") {
      const rows = await fetchAllRows("pfms_dropdown", "category, value", supabase, (q) =>
        q.in("category", ["Engineers", "QC-Checklist", "Reject Type (QC)"])
      );
      const byCat: Record<string, string[]> = {};
      for (const r of rows as any[]) {
        const cat = r.category?.trim();
        const val = r.value?.trim();
        if (!cat || !val) continue;
        if (!byCat[cat]) byCat[cat] = [];
        if (!byCat[cat].includes(val)) byCat[cat].push(val);
      }
      return NextResponse.json({
        success: true,
        data: {
          engineersOptions: byCat["Engineers"] || [],
          qcChecklistOptions: byCat["QC-Checklist"] || [],
          rejectTypeQcOptions: byCat["Reject Type (QC)"] || [],
        },
      });
    }

    // Lean approver list for Vendor Negotiation (~150 B) — replaces downloading ~1.96 MB.
    if (section === "negotiation-options") {
      const approvedByOptions = await fetchDropdownCategoryOptions("Approved By");
      return NextResponse.json({ success: true, data: { approvedByOptions } });
    }

    // Lean accountant list for Receipt in Tally — replaces downloading the full ~2 MB payload.
    if (section === "tally-entry-options") {
      const accountsOptions = await fetchDropdownCategoryOptions("Accounts");
      return NextResponse.json({ success: true, data: { accountsOptions } });
    }

    // Lean vendor names + payment terms for Update 3 Vendors — avoids downloading the full
    // ~1.96 MB no-section payload (and its 5k+ lto_items catalog).
    if (section === "update-3-vendors-options") {
      const [vendorRows, paymentTermsOptions] = await Promise.all([
        fetchAllRows("pfms_vendor-master", "vendor_name"),
        fetchDropdownCategoryOptions("Payment Terms (Stage3)"),
      ]);
      const vendorListOptions = Array.from(
        new Set((vendorRows || []).map((r: any) => r.vendor_name?.trim()).filter(Boolean))
      );
      return NextResponse.json({
        success: true,
        data: { vendorListOptions, paymentTermsOptions },
      });
    }

    // Lean godown list for Material Received (~100 B) — replaces calling the full ~1.96 MB
    // no-section GET just to populate the Receiving godown dropdown.
    if (section === "material-received-options") {
      const godownOptions = await fetchDropdownCategoryOptions("Godown");
      return NextResponse.json({ success: true, data: { godownOptions } });
    }

    // Lean transporter option list for Follow-Up Vendor (~300 B) — replaces calling the
    // full ~1.96 MB no-section GET just to populate TransporterCombobox.
    if (section === "follow-up-options") {
      const transporterOptions = await fetchDropdownCategoryOptions("Transporter");
      return NextResponse.json({ success: true, data: { transporterOptions } });
    }

    // Lean option lists for Create Indent / Indent Approval (~400 B, zero items) — replaces
    // loading the full ~5300-item catalog on mount now that pickers use section=item-search.
    if (section === "indent-options") {
      const dropdownRows = await fetchAllRows("pfms_dropdown", "category, value");
      const optionsByCategory: Record<string, string[]> = {};
      for (const row of dropdownRows as any[]) {
        const cat = row.category?.trim();
        const val = row.value?.trim();
        if (!cat || !val) continue;
        if (!optionsByCategory[cat]) optionsByCategory[cat] = [];
        if (!optionsByCategory[cat].includes(val)) optionsByCategory[cat].push(val);
      }
      const getOptions = (category: string) => optionsByCategory[category] || [];
      return NextResponse.json({
        success: true,
        data: {
          createdByOptions: getOptions("Created By"),
          warehouseOptions: getOptions("Wharehouse"),
          uomOptions: getOptions("UOM"),
          purchaserOptions: getOptions("Purchaser"),
        },
      });
    }

    // Server-side item picker search (max 100 rows, optional category filter) — mirrors
    // LTO's ItemSearchMenu pattern so modals never download the full 5k+ item catalog.
    if (section === "item-search") {
      const q = (searchParams.get("q") || "").trim();
      const category = (searchParams.get("category") || "").trim();
      const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "100", 10) || 100));
      const embed = category
        ? "lto_item_commons!inner(item_category, purchaser)"
        : "lto_item_commons(item_category, purchaser)";

      let query = ltoSupabase
        .from("lto_items")
        .select(`item_code, item_name, ${embed}`);
      if (category) query = query.eq("lto_item_commons.item_category", category);
      if (q) {
        const escaped = q.toUpperCase().replace(/[\\%_]/g, "\\$&");
        query = query.ilike("search_text", `%${escaped}%`);
      }
      query = query.order("item_name", { ascending: true }).limit(limit);

      const { data: rows, error } = await query;
      if (error) throw error;

      const items = (rows || [])
        .map(withCommonFields)
        .filter((r: any) => r.item_name)
        .map((r: any) => ({
          itemCode: (r.item_code || "").trim(),
          category: (r.item_category || "").trim(),
          itemName: (r.item_name || "").trim(),
          purchaser: (r.purchaser || "").trim(),
        }));
      return NextResponse.json({ success: true, data: { items } });
    }

    // Lightweight payload for the Create Indent form (stage-pages/create-indent/
    // create-indent-pending.tsx): just the 3 small dropdown categories it needs plus a
    // trimmed item catalog projection (code/category/name/purchaser only, not the full
    // ~5000-row `items`/`vendors`/`responsiblePersons`/`holidays` payload the no-`section`
    // request below returns). Cuts that request from ~1.9MB to a few hundred KB.
    if (section === "create-indent") {
      const [dropdownRows, itemRows] = await Promise.all([
        fetchAllRows("pfms_dropdown", "category, value"),
        fetchAllRows("lto_items", "item_code, item_name, lto_item_commons(item_category, purchaser)", ltoSupabase),
      ]);
      const optionsByCategory: Record<string, string[]> = {};
      for (const row of dropdownRows as any[]) {
        const cat = row.category?.trim();
        const val = row.value?.trim();
        if (!cat || !val) continue;
        if (!optionsByCategory[cat]) optionsByCategory[cat] = [];
        if (!optionsByCategory[cat].includes(val)) optionsByCategory[cat].push(val);
      }
      const getOptions = (category: string) => optionsByCategory[category] || [];
      const dropdownData = itemRows
        .map(withCommonFields)
        .filter((r: any) => r.item_name)
        .map((r: any) => ({
          itemCode: (r.item_code || "").trim(),
          category: (r.item_category || "").trim(),
          itemName: (r.item_name || "").trim(),
          purchaser: (r.purchaser || "").trim(),
        }));
      return NextResponse.json({
        success: true,
        data: {
          createdByOptions: getOptions("Created By"),
          warehouseOptions: getOptions("Wharehouse"),
          uomOptions: getOptions("UOM"),
          purchaserOptions: getOptions("Purchaser"),
          dropdownData,
        },
      });
    }

    if (section === "items") {
      // Server-side search + pagination — mirrors Lead-To-Order-Supabase-New's own Master >
      // Items list (src/pages/Master/Items.jsx): the Items Master tab fetches one block of
      // rows at a time (see `from`/`to`, set by the client to a 5-page/100-row block) instead
      // of this catalog's full ~5000+ rows, and reuses lto_items' existing `search_text`
      // trigram index (see Lead-To-Order-Supabase-New/Database/48_item_refactor_batch1.sql)
      // for the search filter instead of scanning + filtering client-side.
      const search = (searchParams.get("search") || "").trim();
      const from = Math.max(0, parseInt(searchParams.get("from") || "0", 10) || 0);
      const to = Math.max(from, parseInt(searchParams.get("to") || "99", 10) || 99);

      let itemsQuery = ltoSupabase
        .from("lto_items")
        .select(`uuid, item_code, item_name, ${COMMON_FIELDS_EMBED}`, { count: "exact" });
      if (search) itemsQuery = itemsQuery.ilike("search_text", `%${search.toUpperCase()}%`);
      itemsQuery = itemsQuery.order("item_name", { ascending: true }).range(from, to);

      const [itemsResult, purchaserOptions] = await Promise.all([
        itemsQuery,
        fetchDropdownCategoryOptions("Purchaser"),
      ]);
      if (itemsResult.error) throw itemsResult.error;

      const items = (itemsResult.data || []).map(withCommonFields).map((r: any) => ({
        id: r.uuid,
        itemCode: (r.item_code || "").trim(),
        category: (r.item_category || "").trim(),
        itemName: (r.item_name || "").trim(),
        purchaser: (r.purchaser || "").trim(),
        commonItemName: (r.common_item_name || "").trim(),
        gstPercent: r.gst_percent ?? null,
        hsnCode: (r.hsn_code || "").trim(),
        srnRequired: r.srn_required === true,
      }));
      return NextResponse.json({
        success: true,
        data: { items, totalCount: itemsResult.count || 0, purchaserOptions },
      });
    }

    // Distinct item categories, for the Add/Edit Item modal's category dropdown — fetched
    // once (lazily, when that modal first opens) and cached client-side, independent of the
    // Items tab's own paginated/searched list above, since the category dropdown needs the
    // full set regardless of which page or search is currently showing.
    if (section === "item-categories") {
      const rows = await fetchAllRows("lto_item_commons", "item_category", ltoSupabase);
      const categories = Array.from(
        new Set((rows || []).map((r: any) => r.item_category?.trim()).filter(Boolean))
      ).sort();
      return NextResponse.json({ success: true, data: { categories } });
    }

    // Lightweight, cacheable option list for the "Location" filter every stage page's
    // filter bar uses (filters indents by pfms_indent_generation.warehouseLocation), not the
    // full combined payload below.
    if (section === "warehouses") {
      // Filter options = locations indents actually have (forms use the master list instead).
      const rows = await fetchAllRows("pfms_indent_generation", "warehouseLocation", supabase, (q) =>
        q.order("id")
      );
      const warehouseOptions = Array.from(new Set(rows.map((r: any) => r.warehouseLocation).filter(Boolean))).sort();
      return NextResponse.json({ success: true, data: { warehouseOptions } });
    }

    if (section === "vendors") {
      const vendorRows = await fetchAllRows(
        "pfms_vendor-master",
        "id, vendor_code, vendor_name, gst_number, contact_number, email_id, created_at, updated_at, updated_by"
      );
      const vendors = (vendorRows || []).map((r: any) => ({
        id: r.id,
        vendorCode: r.vendor_code?.trim() || "",
        vendorName: r.vendor_name?.trim() || "",
        gstNumber: r.gst_number?.trim() || "",
        contactNumber: r.contact_number?.trim() || "",
        emailId: r.email_id?.trim() || "",
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        updatedBy: r.updated_by || "",
      }));
      return NextResponse.json({ success: true, data: { vendors } });
    }

    if (section === "responsible") {
      const [responsibleRows, responsiblePersonOptions] = await Promise.all([
        fetchAllRows("pfms_tat", "id, stage_name, duration_in_minutes, responsible_persons"),
        fetchDropdownCategoryOptions("Responsible Person"),
      ]);
      const responsiblePersons = (responsibleRows || []).map((r: any) => ({
        id: r.id,
        stageName: r.stage_name,
        durationMinutes: r.duration_in_minutes,
        responsibleNames: Array.isArray(r.responsible_persons) ? r.responsible_persons : [],
      }));
      return NextResponse.json({
        success: true,
        data: { responsiblePersons, responsiblePersonOptions, officeHours: OFFICE_HOURS },
      });
    }

    if (section === "holidays") {
      let holidayRows: any[] = [];
      try {
        holidayRows = await fetchAllRows("pfms_holidays", "id, holiday_date, day, holiday_name");
      } catch (err) {
        console.error("Error fetching holidays in dropdowns GET (section=holidays):", err);
      }
      const holidays = (holidayRows || [])
        .map((r: any) => ({
          id: r.id,
          date: r.holiday_date,
          day: r.day || "",
          name: r.holiday_name || "",
        }))
        .sort((a: any, b: any) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      return NextResponse.json({ success: true, data: { holidays } });
    }

    // 1. Fetch all dropdown options (normalized category/value pairs)
    const dropdownRows = await fetchAllRows("pfms_dropdown", "category, value");

    // 2. Fetch all catalog items using the batching loop. Source: lto_items (the shared
    // Lead-To-Order/OTP/Service item catalog, now PFMS's source of truth too — see
    // utils/supabase/lto-server.ts). pfms_item_master is kept around unused, not dropped.
    // Category / purchaser come from the item's common (lto_item_commons).
    const itemRows = (
      await fetchAllRows("lto_items", `uuid, item_code, item_name, ${COMMON_FIELDS_EMBED}`, ltoSupabase)
    ).map(withCommonFields);

    // 3. Fetch all vendors using the batching loop
    const vendorRows = await fetchAllRows(
      "pfms_vendor-master",
      "id, vendor_code, vendor_name, gst_number, contact_number, email_id, created_at, updated_at, updated_by"
    );

    // Fetch all stage TAT / responsible-person rows
    const responsibleRows = await fetchAllRows(
      "pfms_tat",
      "id, stage_name, duration_in_minutes, responsible_persons"
    );

    // Fetch holidays from pfms_holidays (fully managed from this Master page — a standalone
    // table with no triggers/links to any other system).
    let holidayRows: any[] = [];
    try {
      holidayRows = await fetchAllRows("pfms_holidays", "id, holiday_date, day, holiday_name");
    } catch (err) {
      console.error("Error fetching holidays in dropdowns GET:", err);
    }

    // 4. Group dropdown rows by category -> unique, non-empty option lists
    const optionsByCategory: Record<string, string[]> = {};
    for (const row of dropdownRows as any[]) {
      const cat = row.category?.trim();
      const val = row.value?.trim();
      if (!cat || !val) continue;
      if (!optionsByCategory[cat]) optionsByCategory[cat] = [];
      if (!optionsByCategory[cat].includes(val)) optionsByCategory[cat].push(val);
    }
    const getOptions = (category: string) => optionsByCategory[category] || [];

    const createdByOptions = getOptions("Created By");
    const warehouseOptions = getOptions("Wharehouse");
    // Fixed list (lib/godowns.ts) — shown to forms but deliberately not in DROPDOWN_CATEGORIES,
    // so it can't be edited from Master: IMS maps these exact labels to its locations.
    const godownOptions = getOptions("Godown");
    const uomOptions = getOptions("UOM");
    const paymentTermsOptions = getOptions("Payment Terms (Stage3)");
    const approvedByOptions = getOptions("Approved By");
    const transporterOptions = getOptions("Transporter");
    const purchaserOptions = getOptions("Purchaser");
    const accountsOptions = getOptions("Accounts");
    const engineersOptions = getOptions("Engineers");
    const responsiblePersonOptions = getOptions("Responsible Person");
    const qcChecklistOptions = getOptions("QC-Checklist");
    const rejectTypeQcOptions = getOptions("Reject Type (QC)");

    const vendorListOptions = Array.from(
      new Set(
        vendorRows
          .map((r: any) => r.vendor_name?.trim())
          .filter(Boolean)
      )
    );

    // Only itemName is required here (not category) — an item freshly synced from
    // LTO/OTP/Service can have a blank item_category/item_code until Indent-Approval
    // resolves it (the "New" tag is just itemCode being blank, no separate column).
    const dropdownData = itemRows
      .filter((r: any) => r.item_name)
      .map((r: any) => ({
        itemCode: (r.item_code || "").trim(),
        category: (r.item_category || "").trim(),
        itemName: (r.item_name || "").trim(),
        purchaser: (r.purchaser || "").trim(),
      }));

    // Construct raw lists for items and vendors management
    const items = (itemRows || []).map((r: any) => ({
      id: r.uuid,
      itemCode: (r.item_code || "").trim(),
      category: (r.item_category || "").trim(),
      itemName: (r.item_name || "").trim(),
      purchaser: (r.purchaser || "").trim(),
      commonItemName: (r.common_item_name || "").trim(),
      gstPercent: r.gst_percent ?? null,
      hsnCode: (r.hsn_code || "").trim(),
      srnRequired: r.srn_required === true,
    }));

    const vendors = (vendorRows || []).map((r: any) => ({
      id: r.id,
      vendorCode: r.vendor_code?.trim() || "",
      vendorName: r.vendor_name?.trim() || "",
      gstNumber: r.gst_number?.trim() || "",
      contactNumber: r.contact_number?.trim() || "",
      emailId: r.email_id?.trim() || "",
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      updatedBy: r.updated_by || "",
    }));

    const responsiblePersons = (responsibleRows || []).map((r: any) => ({
      id: r.id,
      stageName: r.stage_name,
      durationMinutes: r.duration_in_minutes,
      responsibleNames: Array.isArray(r.responsible_persons) ? r.responsible_persons : [],
    }));

    const holidays = (holidayRows || [])
      .map((r: any) => ({
        id: r.id,
        date: r.holiday_date,
        day: r.day || "",
        name: r.holiday_name || "",
      }))
      .sort((a: any, b: any) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    return NextResponse.json({
      success: true,
      data: {
        createdByOptions,
        warehouseOptions,
        godownOptions,
        uomOptions,
        paymentTermsOptions,
        approvedByOptions,
        transporterOptions,
        vendorListOptions,
        purchaserOptions,
        accountsOptions,
        engineersOptions,
        responsiblePersonOptions,
        qcChecklistOptions,
        rejectTypeQcOptions,
        dropdownData,
        items,
        vendors,
        responsiblePersons,
        officeHours: OFFICE_HOURS,
        holidays,
      },
    });
  } catch (error: any) {
    console.error("Error in dropdowns API GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { action } = body;

    if (action === "addDropdownOption") {
      const { column, value } = body;
      if (!column || !value) {
        return NextResponse.json({ success: false, error: "Missing column or value" }, { status: 400 });
      }
      if (!DROPDOWN_CATEGORIES.includes(column)) {
        return NextResponse.json({ success: false, error: `Unknown dropdown category "${column}"` }, { status: 400 });
      }

      const { error } = await supabase
        .from("pfms_dropdown")
        .insert({
          id: randomUUID(),
          category: column,
          value: value.trim(),
        });

      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (action === "upsertResponsible") {
      const { id, stageName, responsiblePersons, durationMinutes } = body;
      if (!stageName) {
        return NextResponse.json({ success: false, error: "Missing stageName" }, { status: 400 });
      }

      // Normalize the responsible-person list: trim, uppercase, drop blanks/duplicates
      const normalizedNames: string[] = Array.from(
        new Set(
          (Array.isArray(responsiblePersons) ? responsiblePersons : [])
            .map((s: string) => s.trim().toUpperCase())
            .filter(Boolean)
        )
      );

      const minutes = durationMinutes !== undefined ? parseInt(durationMinutes) || 0 : 0;

      // Find the row by id or stage_name
      let targetId = id;
      if (!targetId) {
        const { data: existing, error: fetchError } = await supabase
          .from("pfms_tat")
          .select("id")
          .eq("stage_name", stageName.trim())
          .maybeSingle();
        if (fetchError) throw fetchError;
        targetId = existing?.id;
      }

      if (targetId) {
        // Update existing record in pfms_tat
        const { error: updateError } = await supabase
          .from("pfms_tat")
          .update({
            responsible_persons: normalizedNames,
            duration_in_minutes: minutes || 60,
            updated_at: new Date().toISOString(),
          })
          .eq("id", targetId);

        if (updateError) throw updateError;
      } else {
        // Insert new record in pfms_tat (id defaults via gen_random_uuid())
        const { error: insertError } = await supabase
          .from("pfms_tat")
          .insert({
            stage_name: stageName.trim(),
            duration_in_minutes: minutes || 60,
            responsible_persons: normalizedNames,
          });

        if (insertError) throw insertError;
      }

      return NextResponse.json({ success: true });
    }

    if (action === "addItem") {
      const { category, itemName, purchaser, commonItemName, gstPercent, hsnCode, srnRequired } = body;
      if (!category || !itemName) {
        return NextResponse.json({ success: false, error: "Missing category or itemName" }, { status: 400 });
      }

      // Server-side duplicate guard — the client also checks this against its already-loaded
      // list, but that's bypassable (stale data, concurrent adds), so re-verify against the DB here.
      const dupError = await findItemDuplicate(itemName.trim(), undefined);
      if (dupError) {
        return NextResponse.json({ success: false, error: dupError }, { status: 409 });
      }

      // Item Code is never typed in — generated here from the category's prefix (see
      // app/api/helper/itemCodeGenerator.ts), same as Indent-Approval's "resolveNewItem"
      // action does for items synced in from Lead-To-Order/OTP/Service.
      const itemCode = await generateItemCode(category.trim());

      // Writes into lto_items — the shared item catalog (Lead-To-Order/OTP/Service also read
      // this). uuid/created_at/updated_at all default on the table itself.
      // Category / purchaser / common name / GST / HSN are then set on the item's common
      // (shared by its Basic / Lite / UT items; the common is created or linked by a DB
      // trigger on insert).
      const { data: inserted, error } = await ltoSupabase
        .from("lto_items")
        .insert({
          item_code: itemCode,
          item_name: itemName.trim(),
          updated_by: "pfms-item-master",
        })
        .select("uuid")
        .single();

      if (error) throw error;
      try {
        await setItemCommonFields(
          ltoSupabase,
          inserted.uuid,
          {
            category: category.trim(),
            purchaser: purchaser?.trim() || null,
            commonItemName: commonItemName?.trim() || null,
            gstPercent: gstPercent === "" || gstPercent === undefined || gstPercent === null ? null : Number(gstPercent),
            hsnCode: hsnCode?.trim() || null,
            srnRequired: srnRequired === undefined ? undefined : srnRequired === true || srnRequired === "yes",
          },
          "pfms-item-master"
        );
      } catch (commonErr: any) {
        if (commonErr instanceof DuplicateCommonNameError) {
          return NextResponse.json({ success: false, error: commonErr.message }, { status: 409 });
        }
        throw commonErr;
      }
      return NextResponse.json({ success: true, itemCode });
    }

    if (action === "updateItem") {
      const { id, itemCode, category, itemName, purchaser, commonItemName, gstPercent, hsnCode, srnRequired } = body;
      if (!id) {
        return NextResponse.json({ success: false, error: "Missing id" }, { status: 400 });
      }
      if (!category || !itemName) {
        return NextResponse.json({ success: false, error: "Missing category or itemName" }, { status: 400 });
      }

      const dupError = await findItemDuplicate(itemName.trim(), itemCode?.trim(), id);
      if (dupError) {
        return NextResponse.json({ success: false, error: dupError }, { status: 409 });
      }

      const { error } = await ltoSupabase
        .from("lto_items")
        .update({
          item_code: itemCode?.trim() || null,
          item_name: itemName.trim(),
          updated_at: new Date().toISOString(),
          updated_by: "pfms-item-master",
        })
        .eq("uuid", id);

      if (error) throw error;
      // Category / purchaser / common name / GST / HSN live on the item's common (shared by
      // its sibling items).
      try {
        await setItemCommonFields(
          ltoSupabase,
          id,
          {
            category: category.trim(),
            purchaser: purchaser?.trim() || null,
            commonItemName: commonItemName?.trim() || null,
            gstPercent: gstPercent === "" || gstPercent === undefined || gstPercent === null ? null : Number(gstPercent),
            hsnCode: hsnCode?.trim() || null,
            srnRequired: srnRequired === undefined ? undefined : srnRequired === true || srnRequired === "yes",
          },
          "pfms-item-master"
        );
      } catch (commonErr: any) {
        if (commonErr instanceof DuplicateCommonNameError) {
          return NextResponse.json({ success: false, error: commonErr.message }, { status: 409 });
        }
        throw commonErr;
      }
      return NextResponse.json({ success: true });
    }

    if (action === "addHoliday") {
      const { date, name } = body;
      if (!date || !name) {
        return NextResponse.json({ success: false, error: "Missing date or name" }, { status: 400 });
      }

      const day = new Date(date).toLocaleDateString("en-US", { weekday: "long" });

      const { error } = await supabase
        .from("pfms_holidays")
        .insert({
          holiday_date: date,
          day,
          holiday_name: name.trim(),
        });

      if (error) {
        if ((error as any).code === "23505") {
          return NextResponse.json({ success: false, error: "A holiday is already set for this date" }, { status: 400 });
        }
        throw error;
      }
      return NextResponse.json({ success: true });
    }

    if (action === "updateHoliday") {
      const { id, date, name } = body;
      if (!id) {
        return NextResponse.json({ success: false, error: "Missing id" }, { status: 400 });
      }
      if (!date || !name) {
        return NextResponse.json({ success: false, error: "Missing date or name" }, { status: 400 });
      }

      const day = new Date(date).toLocaleDateString("en-US", { weekday: "long" });

      const { error } = await supabase
        .from("pfms_holidays")
        .update({
          holiday_date: date,
          day,
          holiday_name: name.trim(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", id);

      if (error) {
        if ((error as any).code === "23505") {
          return NextResponse.json({ success: false, error: "A holiday is already set for this date" }, { status: 400 });
        }
        throw error;
      }
      return NextResponse.json({ success: true });
    }

    if (action === "addVendor") {
      const { vendorName, gstNumber, contactNumber, emailId, updatedBy } = body;
      if (!vendorName) {
        return NextResponse.json({ success: false, error: "Missing vendorName" }, { status: 400 });
      }
      if (!gstNumber || !GST_PATTERN.test(gstNumber.trim().toUpperCase())) {
        return NextResponse.json({ success: false, error: "A valid 15-character GST number is required" }, { status: 400 });
      }
      if (!contactNumber || !CONTACT_PATTERN.test(contactNumber.trim())) {
        return NextResponse.json({ success: false, error: "A valid 10-digit contact number is required" }, { status: 400 });
      }
      if (emailId && !EMAIL_PATTERN.test(emailId.trim())) {
        return NextResponse.json({ success: false, error: "Invalid email address" }, { status: 400 });
      }

      const dupError = await findVendorDuplicate(vendorName.trim());
      if (dupError) {
        return NextResponse.json({ success: false, error: dupError }, { status: 409 });
      }

      // vendor_code is DB-generated (trigger: V<current_max+1> via pfms_vendor_code_seq) —
      // never supplied here. id similarly defaults to gen_random_uuid().
      const { data, error } = await supabase
        .from("pfms_vendor-master")
        .insert({
          vendor_name: vendorName.trim(),
          gst_number: gstNumber.trim().toUpperCase(),
          contact_number: contactNumber.trim(),
          email_id: emailId?.trim() || null,
          updated_by: updatedBy || null,
        })
        .select("id, vendor_code")
        .single();

      if (error) {
        if ((error as any).code === "23505") {
          return NextResponse.json({ success: false, error: `Vendor "${vendorName}" already exists.` }, { status: 409 });
        }
        throw error;
      }
      return NextResponse.json({ success: true, id: data.id, vendorCode: data.vendor_code });
    }

    if (action === "updateVendor") {
      const { id, vendorName, gstNumber, contactNumber, emailId, updatedBy } = body;
      if (!id) {
        return NextResponse.json({ success: false, error: "Missing id" }, { status: 400 });
      }
      if (!vendorName) {
        return NextResponse.json({ success: false, error: "Missing vendorName" }, { status: 400 });
      }
      if (!gstNumber || !GST_PATTERN.test(gstNumber.trim().toUpperCase())) {
        return NextResponse.json({ success: false, error: "A valid 15-character GST number is required" }, { status: 400 });
      }
      if (!contactNumber || !CONTACT_PATTERN.test(contactNumber.trim())) {
        return NextResponse.json({ success: false, error: "A valid 10-digit contact number is required" }, { status: 400 });
      }
      if (emailId && !EMAIL_PATTERN.test(emailId.trim())) {
        return NextResponse.json({ success: false, error: "Invalid email address" }, { status: 400 });
      }

      const dupError = await findVendorDuplicate(vendorName.trim(), id);
      if (dupError) {
        return NextResponse.json({ success: false, error: dupError }, { status: 409 });
      }

      const { error } = await supabase
        .from("pfms_vendor-master")
        .update({
          vendor_name: vendorName.trim(),
          gst_number: gstNumber.trim().toUpperCase(),
          contact_number: contactNumber.trim(),
          email_id: emailId?.trim() || null,
          updated_by: updatedBy || null,
        })
        .eq("id", id);

      if (error) {
        if ((error as any).code === "23505") {
          return NextResponse.json({ success: false, error: `Vendor "${vendorName}" already exists.` }, { status: 409 });
        }
        throw error;
      }
      return NextResponse.json({ success: true });
    }

    // --- Rename/remap an unmatched Item Name across existing indents (Master data-cleanup
    // tool). Only ever repoints itemName (and the itemCode/category that go with it) on
    // pfms_indent_generation and pfms_order-cancellation — Serial Generation, Dashboard,
    // etc. all read itemName by joining back to pfms_indent_generation, so nothing else
    // needs to change. `toItemId` must be an existing lto_items row (uuid).
    if (action === "renameItem") {
      const { fromName, toItemId, indentNos } = body;
      if (!fromName || !toItemId) {
        return NextResponse.json({ success: false, error: "Missing fromName or toItemId" }, { status: 400 });
      }
      if (!Array.isArray(indentNos) || indentNos.length === 0) {
        return NextResponse.json({ success: false, error: "Missing indentNos" }, { status: 400 });
      }

      const { data: targetRow, error: targetError } = await ltoSupabase
        .from("lto_items")
        .select(`item_code, item_name, ${COMMON_FIELDS_EMBED}`)
        .eq("uuid", toItemId)
        .maybeSingle();
      if (targetError) throw targetError;
      const target = targetRow ? withCommonFields(targetRow) : null;
      if (!target) {
        return NextResponse.json({ success: false, error: "Target item not found in Item Master" }, { status: 404 });
      }

      const updatePayload = {
        itemName: target.item_name,
        category: target.item_category,
        itemCode: target.item_code,
      };

      // Match by the exact indentNo set the mismatch report already grouped this name
      // under, not by re-querying itemName — an `ilike` with no wildcards is an exact
      // (case-insensitive) string match against the raw DB value, and it silently
      // matched zero rows whenever that value had whitespace the report's grouping had
      // already `.trim()`-ed away, leaving "Apply" a no-op that reported "Fixed 0 indents".
      const { data: updatedIndents, error: indentError } = await supabase
        .from("pfms_indent_generation")
        .update(updatePayload)
        .in("indentNo", indentNos)
        .select("indentNo");
      if (indentError) throw indentError;

      const { error: cancelError } = await supabase
        .from("pfms_order-cancellation")
        .update({ itemName: target.item_name })
        .in("indentNo", indentNos);
      if (cancelError) throw cancelError;

      return NextResponse.json({ success: true, updatedCount: (updatedIndents || []).length });
    }

    // --- Rename/remap an unmatched Vendor Name across existing records. Repoints
    // pfms_negotiation.selectedVendorName and the vendor1/2/3Name columns on
    // pfms_update-3-vendors wherever they hold the old (unmatched) name. `toVendorId`
    // must be an existing pfms_vendor-master row.
    if (action === "renameVendor") {
      const { fromName, toVendorId, indentNos } = body;
      if (!fromName || !toVendorId) {
        return NextResponse.json({ success: false, error: "Missing fromName or toVendorId" }, { status: 400 });
      }
      if (!Array.isArray(indentNos) || indentNos.length === 0) {
        return NextResponse.json({ success: false, error: "Missing indentNos" }, { status: 400 });
      }

      const { data: target, error: targetError } = await supabase
        .from("pfms_vendor-master")
        .select("vendor_name")
        .eq("id", toVendorId)
        .maybeSingle();
      if (targetError) throw targetError;
      if (!target) {
        return NextResponse.json({ success: false, error: "Target vendor not found in Vendor Master" }, { status: 404 });
      }
      const toName = target.vendor_name;

      // Same fix as renameItem above: match by the report's own indentNo set instead of
      // re-querying selectedVendorName with an exact-match `ilike`, which silently missed
      // rows whose stored value had whitespace the report's grouping had already trimmed.
      const { data: updatedNeg, error: negError } = await supabase
        .from("pfms_negotiation")
        .update({ selectedVendorName: toName })
        .in("indentNo", indentNos)
        .select("indentNo");
      if (negError) throw negError;

      let updatedVendorSlots = 0;
      for (const col of ["vendor1Name", "vendor2Name", "vendor3Name"]) {
        const { data: updated, error: colError } = await supabase
          .from("pfms_update-3-vendors")
          .update({ [col]: toName })
          .ilike(col, fromName.trim())
          .select("indentNo");
        if (colError) throw colError;
        updatedVendorSlots += (updated || []).length;
      }

      return NextResponse.json({
        success: true,
        updatedCount: (updatedNeg || []).length,
        updatedVendorSlots,
      });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("Error in POST /api/dropdowns:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get("action");

    if (action === "deleteDropdownOption") {
      const column = searchParams.get("column");
      const value = searchParams.get("value");

      if (!column || !value) {
        return NextResponse.json({ success: false, error: "Missing column or value" }, { status: 400 });
      }

      const { error } = await supabase
        .from("pfms_dropdown")
        .delete()
        .eq("category", column)
        .eq("value", value);

      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (action === "deleteItem") {
      const id = searchParams.get("id");
      if (!id) {
        return NextResponse.json({ success: false, error: "Missing id" }, { status: 400 });
      }

      // lto_items is the SHARED catalog — Lead-To-Order/OTP/Service read/write it too, and
      // lto_item_specs (LTO's rate/spec rows) cascade-deletes off its uuid. Deleting an item
      // here now removes it everywhere, not just from PFMS.
      const { error } = await ltoSupabase
        .from("lto_items")
        .delete()
        .eq("uuid", id);

      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (action === "deleteHoliday") {
      const id = searchParams.get("id");
      if (!id) {
        return NextResponse.json({ success: false, error: "Missing id" }, { status: 400 });
      }

      const { error } = await supabase
        .from("pfms_holidays")
        .delete()
        .eq("id", id);

      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (action === "deleteVendor") {
      const id = searchParams.get("id");
      if (!id) {
        return NextResponse.json({ success: false, error: "Missing id" }, { status: 400 });
      }

      const { error } = await supabase
        .from("pfms_vendor-master")
        .delete()
        .eq("id", id);

      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("Error in DELETE /api/dropdowns:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
