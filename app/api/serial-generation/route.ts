import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { ltoSupabase } from "@/utils/supabase/lto-server";
import { COMMON_FIELDS_EMBED } from "@/utils/supabase/lto-item-common";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";
import { pushToIms } from "@/lib/ims-sync";

export async function GET(request: NextRequest) {
  try {
    const prefix = request.nextUrl.searchParams.get("prefix");
    const isDirectParam = request.nextUrl.searchParams.get("isDirect") === "true" || (prefix && prefix.startsWith("SN-DIR-"));

    if (prefix) {
      const tableName = isDirectParam ? "pfms_direct_serial_numbers" : "pfms_serial-number";
      const { data: serials, error } = await supabase
        .from(tableName)
        .select("serialNo")
        .ilike("serialNo", `${prefix}%`);
      if (error) throw error;
      let maxSeq = 0;
      for (const s of (serials || [])) {
        if (!s.serialNo) continue;
        const suffix = s.serialNo.startsWith(prefix)
          ? s.serialNo.slice(prefix.length)
          : (s.serialNo.split("/").pop() || "");
        const match = suffix.match(/^\d+/);
        if (match) {
          const seqNum = parseInt(match[0], 10);
          if (!isNaN(seqNum) && seqNum > maxSeq) {
            maxSeq = seqNum;
          }
        } else {
          const parts = s.serialNo.split("/");
          if (parts.length >= 3) {
            const seqNum = parseInt(parts[2], 10);
            if (!isNaN(seqNum) && seqNum > maxSeq) {
              maxSeq = seqNum;
            }
          }
        }
      }
      return NextResponse.json({ success: true, nextSequence: maxSeq + 1 });
    }

    const liftNo = request.nextUrl.searchParams.get("liftNo");
    if (liftNo) {
      const { data: serials, error } = await supabase
        .from("pfms_serial-number")
        .select("serialNo")
        .eq("liftNo", liftNo)
        .eq("skipped", false);
      if (error) throw error;
      return NextResponse.json({ success: true, serials: (serials || []).map(s => s.serialNo) });
    }

    const tab = request.nextUrl.searchParams.get("tab");
    if (tab === "pending" || tab === "history") {
      return await fetchTabPage(request, tab);
    }

    if (request.nextUrl.searchParams.get("counts") === "true") {
      return await fetchTabCounts(request);
    }

    // No recognized query shape.
    return NextResponse.json({ success: false, error: "Missing tab/prefix/liftNo parameter" }, { status: 400 });

  } catch (error: any) {
    console.error("Error in serial-generation GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// Name cleaning + fuzzy match used to backfill pfms_vendor-master codes when a negotiation's
// selectedVendorName doesn't match the master list exactly (abbreviations, punctuation, etc).
function cleanVendorName(name: string) {
  if (!name) return "";
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/\b(ms|limited|ltd|pvt|co|company|private)\b/g, "")
    .trim();
}

function findBestVendorMatch(negName: string, validMasters: any[]) {
  const nameLower = negName.trim().toLowerCase();

  let best = validMasters.find((m: any) => m.vendor_name?.trim().toLowerCase() === nameLower);
  if (best) return best;

  const cleanNeg = cleanVendorName(negName);
  if (!cleanNeg) return null;

  best = validMasters.find((m: any) => cleanVendorName(m.vendor_name) === cleanNeg);
  if (best) return best;

  if (cleanNeg.length >= 6) {
    best = validMasters.find((m: any) => {
      const cleanMaster = cleanVendorName(m.vendor_name);
      return cleanMaster && cleanMaster.length >= 6 &&
        (cleanMaster.includes(cleanNeg) || cleanNeg.includes(cleanMaster));
    });
    if (best) return best;
  }

  best = validMasters.find((m: any) => {
    const cleanMaster = cleanVendorName(m.vendor_name);
    if (!cleanMaster || cleanMaster.length < 8 || cleanNeg.length < 8) return false;
    return cleanMaster.substring(0, 8) === cleanNeg.substring(0, 8);
  });

  return best || null;
}

// Shared RPC-param builder (purchaser visibility, location, search) for both fetchTabPage
// (actual rows, via pfms_serial_generation_page) and fetchTabCounts (badge counts, via
// pfms_serial_generation_counts) — kept in one place so the two can never drift out of sync.
// These call parameterized SQL functions instead of a fixed view: same anti-join/join logic,
// but filters are passed in rather than baked into a persistent view object.
function feedFilterParams(params: URLSearchParams) {
  const search = (params.get("search") || "").trim();
  const location = params.get("location") || "All";
  const role = params.get("role") || "";
  const records = params.get("records") || "";
  // Purchaser-based visibility — mirrors lib/utils.ts#canViewPurchaserRecord, enforced
  // server-side instead of filtering an already-downloaded full list client-side.
  const access = (records || "ALL").trim().toUpperCase();
  return {
    p_role: role,
    p_access: role.toUpperCase() === "ADMIN" ? "ALL" : access,
    p_location: location,
    p_search: search || null,
  };
}

// Serial Generation's Pending/History tabs, server-paginated + server-searched via the
// pfms_serial_generation_page/_counts RPC functions (joins material-received/lift/indent/
// negotiation/po-entry, classify pending vs history by serial existence, and exclude
// cancelled indents — all in SQL). Replaces the old "fetch every receipt + every serial +
// the full item/vendor catalogs, then filter/paginate in memory" approach, which shipped the
// whole dataset (~4MB+) on every load regardless of what the user actually needed to see.
async function fetchTabPage(request: NextRequest, tab: "pending" | "history") {
  const params = request.nextUrl.searchParams;
  const page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(params.get("pageSize") || "25", 10) || 25));
  const search = (params.get("search") || "").trim();
  const safeSearch = search.replace(/[(),]/g, "").trim();
  const indentFilter = params.get("indentFilter") || "no_filter";

  // Direct (bypass-PO) serial batches live in a separate table with no liftNo/indentNo/purchaser,
  // so they can't be part of the feed view's query/pagination. They're rare and small (a handful
  // of batches), so we fetch+filter the whole set in memory and treat it as a virtual block placed
  // before the view's rows in History's ordering — computed up front so the view's .range() can be
  // offset to account for it, keeping totalCount and page boundaries consistent across every page
  // (not just page 1).
  let directGroups: { batchId: string; items: any[]; first: any }[] = [];
  if (tab === "history") {
    const { data: directSerials } = await supabase
      .from("pfms_direct_serial_numbers")
      .select("*")
      .order("createdAt", { ascending: false });

    const groupedDirectMap = new Map<string, any[]>();
    for (const ds of (directSerials || [])) {
      const key = ds.batchId || ds.id;
      const list = groupedDirectMap.get(key) || [];
      list.push(ds);
      groupedDirectMap.set(key, list);
    }

    const lowerSearch = safeSearch.toLowerCase();
    for (const [batchId, items] of groupedDirectMap.entries()) {
      const first = items[0];
      if (lowerSearch && !(first.itemName?.toLowerCase().includes(lowerSearch) || first.vendorName?.toLowerCase().includes(lowerSearch))) {
        continue;
      }
      directGroups.push({ batchId, items, first });
    }
  }
  const directTotal = directGroups.length;

  const overallStart = (page - 1) * pageSize;
  const overallEnd = page * pageSize; // exclusive
  const directSlice = directGroups.slice(Math.max(0, overallStart), Math.max(0, overallEnd));
  const viewStart = Math.max(0, overallStart - directTotal);
  const viewEnd = Math.max(0, overallEnd - directTotal); // exclusive

  const feedParams = feedFilterParams(params);
  const { data: countsRow, error: countsError } = await supabase.rpc("pfms_serial_generation_counts", feedParams).single();
  if (countsError) throw countsError;
  const viewTotalCount = (tab === "pending" ? (countsRow as any)?.pending_count : (countsRow as any)?.history_count) || 0;

  let rows: any[] = [];
  if (viewEnd > viewStart) {
    const { data, error } = await supabase.rpc("pfms_serial_generation_page", {
      ...feedParams,
      p_tab: tab,
      p_sort_desc: indentFilter === "decreasing",
      p_limit: viewEnd - viewStart,
      p_offset: viewStart,
    });
    if (error) throw error;
    rows = data || [];
  }

  const totalCount = directTotal + viewTotalCount;

  const liftNos = Array.from(new Set(rows.map((r: any) => r.liftNo).filter(Boolean)));

  const [{ data: pageSerials }, { data: ledgerRows }] = await Promise.all([
    liftNos.length
      ? supabase.from("pfms_serial-number").select("liftNo, serialNo, qrLink, timestamp, skipped").in("liftNo", liftNos)
      : Promise.resolve({ data: [] as any[] }),
    liftNos.length
      ? supabase.from("pfms_lift_qc_resolution").select("liftNo, passedQty, repairedQty").in("liftNo", liftNos)
      : Promise.resolve({ data: [] as any[] }),
  ]);

  const serialsByLift = new Map<string, any[]>();
  for (const s of (pageSerials || [])) {
    const list = serialsByLift.get(s.liftNo) || [];
    list.push(s);
    serialsByLift.set(s.liftNo, list);
  }
  const ledgerMap = new Map((ledgerRows || []).map((l: any) => [l.liftNo, l]));

  const pageRecords: any[] = directSlice.map(({ batchId, items, first }) => ({
    id: `direct_${batchId}`,
    raIndex: null,
    isDirect: true,
    data: {
      indentNo: "DIRECT",
      liftNo: "-",
      vendorName: first.vendorName || "-",
      poNumber: "-",
      itemName: first.itemName || "",
      receivedQty: items.length,
      invoiceDate: first.invoiceDate || "",
      invoiceNo: "Direct",
      invoiceCopy: "-",
      poCopy: "-",
      warrantyExpiry: first.warrantyExpiry || "",
      productExpiry: first.productExpiry || "",
      planned: "-",
      actual: first.timestamp || first.createdAt || null,
      serials: items.map((s: any) => ({ serialNo: s.serialNo, qrLink: s.qrLink })),
    },
  }));

  pageRecords.push(...rows.map((r: any) => {
    const liftSerials = serialsByLift.get(r.liftNo) || [];
    let readyQty = r.receivedQty || 0;
    if (r.qcRequired === "yes") {
      const ledger: any = ledgerMap.get(r.liftNo);
      readyQty = ledger ? (ledger.passedQty || 0) + (ledger.repairedQty || 0) : 0;
    }
    return {
      id: `${r.indentNo || ""}_${r.liftNo || ""}`,
      raIndex: null,
      data: {
        indentNo: r.indentNo || "",
        liftNo: r.liftNo || "",
        vendorName: r.selectedVendorName || "-",
        poNumber: r.poNumber || "-",
        itemName: r.itemName || "",
        receivedQty: r.receivedQty || 0,
        readyQty,
        invoiceDate: r.invoiceDate || "",
        invoiceNo: r.invoiceNumber || "",
        invoiceCopy: r.billAttachment || "",
        poCopy: r.poCopy || "",
        warrantyExpiry: r.receiptWarrantyExpiry || "",
        productExpiry: r.productExpiryDate || "",
        planned: r.plannedSerialGen || "",
        actual: liftSerials.length > 0 ? liftSerials[0].timestamp : null,
        skipped: liftSerials.some((s: any) => s.skipped),
        serials: liftSerials.filter((s: any) => !s.skipped).map((s: any) => ({ serialNo: s.serialNo, qrLink: s.qrLink })),
        purchaser: r.purchaser || null,
        warehouseLocation: r.warehouseLocation || "",
      },
    };
  }));

  // Item/vendor codes — only looked up for names actually present on this page, not the whole catalog.
  const itemNames: string[] = Array.from(new Set(pageRecords.map((r: any) => r.data.itemName).filter(Boolean)));
  const vendorNames: string[] = Array.from(new Set(pageRecords.map((r: any) => r.data.vendorName).filter((v: string) => v && v !== "-")));

  const [{ data: itemsMaster }, { data: vendorsMaster }] = await Promise.all([
    itemNames.length
      ? ltoSupabase.from("lto_items").select(`item_code, item_name, ${COMMON_FIELDS_EMBED}`).in("item_name", itemNames)
      : Promise.resolve({ data: [] as any[] }),
    vendorNames.length
      ? supabase.from("pfms_vendor-master").select("vendor_code, vendor_name")
      : Promise.resolve({ data: [] as any[] }),
  ]);

  const itemCodeMap: Record<string, string> = {};
  // Unknown/unmatched items are simply absent here — frontend treats a missing entry as "not required".
  const srnRequiredMap: Record<string, boolean> = {};
  (itemsMaster || []).forEach((row: any) => {
    const name = row.item_name?.trim();
    const code = row.item_code?.trim();
    if (name && code) itemCodeMap[name] = code;
    if (name && row.lto_item_commons?.srn_required === true) srnRequiredMap[name] = true;
  });

  const vendorCodeMap: Record<string, string> = {};
  const validMasters = (vendorsMaster || []).filter(
    (m: any) => m.vendor_code && m.vendor_code !== "null" && m.vendor_code !== ""
  );
  validMasters.forEach((row: any) => {
    const name = row.vendor_name?.trim();
    const code = row.vendor_code?.trim();
    if (name && code) vendorCodeMap[name] = code;
  });
  for (const vendorName of vendorNames) {
    if (!vendorCodeMap[vendorName]) {
      const match = findBestVendorMatch(vendorName, validMasters);
      if (match) vendorCodeMap[vendorName] = match.vendor_code.trim();
    }
  }

  return NextResponse.json({
    success: true,
    rows: pageRecords,
    totalCount,
    itemCodeMap,
    vendorCodeMap,
    srnRequiredMap,
  });
}

// Cheap, row-free counts for the Pending/History tab badges — respects the same search/location/
// access filters as fetchTabPage so the badge numbers always match what paging through that tab
// would actually show, without ever downloading the rows themselves.
async function fetchTabCounts(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  const { data: countsRow, error } = await supabase.rpc("pfms_serial_generation_counts", feedFilterParams(params)).single();
  if (error) throw error;

  let historyCount = (countsRow as any)?.history_count || 0;
  const search = (params.get("search") || "").trim().toLowerCase();
  const { data: directSerials } = await supabase
    .from("pfms_direct_serial_numbers")
    .select("batchId, id, itemName, vendorName");
  const batchIds = new Set<string>();
  for (const ds of (directSerials || [])) {
    if (search && !(ds.itemName?.toLowerCase().includes(search) || ds.vendorName?.toLowerCase().includes(search))) continue;
    batchIds.add(ds.batchId || ds.id);
  }
  historyCount += batchIds.size;

  return NextResponse.json({ success: true, pendingCount: (countsRow as any)?.pending_count || 0, historyCount });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { records, isDirect, directForm, serials } = body;

    const now = getLocalTimestamp();

    if (isDirect) {
      if (!directForm || !serials || serials.length === 0) {
        return NextResponse.json({ success: false, error: "Missing direct form data" }, { status: 400 });
      }

      const batchId = `DIR-BATCH-${Date.now()}`;

      // Calculate warranty expiration
      let formattedWarrantyEnd = null;
      if (directForm.invoiceDate && directForm.duration) {
        const d = new Date(directForm.invoiceDate);
        const months = parseInt(directForm.duration, 10);
        if (!isNaN(d.getTime()) && !isNaN(months)) {
          d.setMonth(d.getMonth() + months);
          formattedWarrantyEnd = getLocalTimestamp(d);
        }
      }

      const invoiceDateTs = directForm.invoiceDate ? getLocalTimestamp(directForm.invoiceDate) : now;

      const directSerialsToInsert = serials.map((s: any) => ({
        id: randomUUID(),
        batchId: batchId,
        timestamp: now,
        itemName: directForm.itemName,
        vendorName: directForm.vendorName,
        invoiceDate: invoiceDateTs,
        warrantyDuration: parseInt(directForm.duration, 10) || 12,
        serialNo: s.serialNo,
        qrLink: s.qrLink || null,
        warrantyExpiry: formattedWarrantyEnd,
        productExpiry: null,
        createdAt: now,
        updatedAt: now
      }));

      // Check duplicates in both pfms_direct_serial_numbers and pfms_serial-number
      const serialNosToCheck = directSerialsToInsert.map((s: any) => s.serialNo).filter(Boolean);
      if (serialNosToCheck.length > 0) {
        const { data: dupDirect } = await supabase
          .from("pfms_direct_serial_numbers")
          .select("serialNo")
          .in("serialNo", serialNosToCheck);

        const { data: dupStandard } = await supabase
          .from("pfms_serial-number")
          .select("serialNo")
          .in("serialNo", serialNosToCheck);

        const existingSerials = [...(dupDirect || []), ...(dupStandard || [])];
        if (existingSerials.length > 0) {
          const dupes = existingSerials.map(e => e.serialNo).join(", ");
          return NextResponse.json({
            success: false,
            error: `Duplicate serial number(s) detected: ${dupes}. Please regenerate serial numbers.`
          }, { status: 400 });
        }
      }

      const { error: insertError } = await supabase
        .from("pfms_direct_serial_numbers")
        .insert(directSerialsToInsert);

      if (insertError) throw insertError;

      return NextResponse.json({ success: true });
    }

    // --- STANDARD PO SERIAL GENERATION ---
    if (!records || records.length === 0) {
      return NextResponse.json({ success: false, error: "No records to process" }, { status: 400 });
    }

    // Calculate planned time for warranty-claim
    const plannedWarrantyClaim = await calculatePlannedTime("warranty-claim");
    const serialsToInsert = [];

    // "Generate = No" is only allowed for items not flagged srn_required.
    const skippedLiftNos: string[] = records.filter((r: any) => r.skipped).map((r: any) => r.liftNo);
    if (skippedLiftNos.length > 0) {
      const { data: liftRows, error: liftError } = await supabase
        .from("pfms_lift")
        .select("liftNo, indent:pfms_indent_generation(itemName)")
        .in("liftNo", skippedLiftNos);
      if (liftError) throw liftError;
      const itemNames = (liftRows || []).map((l: any) => l.indent?.itemName).filter(Boolean);
      const { data: items, error: itemsError } = await ltoSupabase
        .from("lto_items")
        .select(`item_name, ${COMMON_FIELDS_EMBED}`)
        .in("item_name", itemNames);
      if (itemsError) throw itemsError;
      const required = (items || []).filter((i: any) => i.lto_item_commons?.srn_required === true);
      if (required.length > 0) {
        return NextResponse.json({
          success: false,
          error: `Serial generation is mandatory for: ${required.map((i: any) => i.item_name).join(", ")}`,
        }, { status: 400 });
      }
    }

    for (const record of records) {
      const liftNo = record.liftNo;
      if (record.skipped) {
        // Marker row only: no warranty/planned dates, so Warranty Claim ignores it.
        serialsToInsert.push({
          id: randomUUID(),
          timestamp: now,
          liftNo,
          serialNo: `SKIPPED-${liftNo}`,
          qrLink: null,
          warrantyExpiry: null,
          productExpiry: null,
          plannedWarrantyClaim: null,
          skipped: true,
          createdAt: now,
          updatedAt: now
        });
        continue;
      }
      for (const s of record.serials) {
        serialsToInsert.push({
          id: randomUUID(),
          timestamp: now,
          liftNo: liftNo,
          serialNo: s.serialNo,
          qrLink: s.qrLink || null,
          warrantyExpiry: s.warrantyExpiry ? getLocalTimestamp(s.warrantyExpiry) : null,
          productExpiry: s.productExpiry ? getLocalTimestamp(s.productExpiry) : null,
          plannedWarrantyClaim: plannedWarrantyClaim,
          skipped: false,
          createdAt: now,
          updatedAt: now
        });
      }
    }

    const serialNosToCheck = serialsToInsert.map(s => s.serialNo).filter(Boolean);
    if (serialNosToCheck.length > 0) {
      const { data: dupDirect } = await supabase
        .from("pfms_direct_serial_numbers")
        .select("serialNo")
        .in("serialNo", serialNosToCheck);

      const { data: dupStandard } = await supabase
        .from("pfms_serial-number")
        .select("serialNo")
        .in("serialNo", serialNosToCheck);

      const existingSerials = [...(dupDirect || []), ...(dupStandard || [])];
      if (existingSerials.length > 0) {
        const dupes = existingSerials.map(e => e.serialNo).join(", ");
        return NextResponse.json({
          success: false,
          error: `Duplicate serial number(s) detected: ${dupes}. Please regenerate serial numbers.`
        }, { status: 400 });
      }
    }

    const { error: insertError } = await supabase
      .from("pfms_serial-number")
      .insert(serialsToInsert);

    if (insertError) throw insertError;

    // Attach these serials to the godown each lift was received into in IMS
    // (best-effort; IMS's Sync picks it up otherwise). No godown is taken
    // here on purpose: the qty was booked IN at the receiving godown at
    // Material Received, and serials must sit in that same place.
    const liftNos = Array.from(new Set(serialsToInsert.filter((s) => !s.skipped).map((s) => s.liftNo)));
    if (liftNos.length > 0) await pushToIms("pfms-serials", { liftNos });

    return NextResponse.json({ success: true });

  } catch (error: any) {
    console.error("Error in serial-generation POST:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
