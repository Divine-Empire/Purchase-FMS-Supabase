import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";

// Vendor selection on this stage (and its admin Edit History dialog) is restricted to
// Vendor Master entries (see stage-pages/update-3-vendors/update-3-vendors.tsx) — no inline
// "create new" anymore. This is the server-side half of that guarantee: reject any vendor
// name that isn't actually registered in pfms_vendor-master, in case anything bypasses the UI.
async function findUnregisteredVendors(names: (string | null | undefined)[]): Promise<string[]> {
  const wanted = Array.from(new Set(names.map((n) => (n || "").trim()).filter(Boolean)));
  if (wanted.length === 0) return [];

  const { data, error } = await supabase
    .from("pfms_vendor-master")
    .select('"Vendor List"');
  if (error) throw error;

  const registered = new Set((data || []).map((r: any) => (r["Vendor List"] || "").trim().toLowerCase()));
  return wanted.filter((n) => !registered.has(n.toLowerCase()));
}

// Shared filter params for both RPCs so tab badges and rows always agree.
// See sql-queries/2026-12-21_update-3-vendors-rpc-pagination.sql.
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
    p_search: search || null,
  };
}

function mapRpcRow(row: any) {
  const hasVendorData = row.status === "completed";
  return {
    id: row.id,
    dbId: row.db_id,
    rowIndex: null,
    stage: 3,
    status: row.status,
    createdAt: row.createdAt,
    history: hasVendorData ? [{ stage: 3, date: row.actual2 || row.createdAt, data: {} }] : [],
    data: {
      indentNumber: row.indentNumber,
      timestamp: row.timestamp,
      createdBy: row.createdBy,
      category: row.category,
      itemName: row.itemName,
      quantity: row.quantity,
      warehouseLocation: row.warehouseLocation,
      itemCode: row.itemCode,
      leadTime: row.leadTime,
      planned2: row.planned2,
      actual2: row.actual2 || null,
      delay2: null,
      status: row.approvalStatus,
      approvedQty: row.approvedQty,
      vendorType: row.vendorType,
      remarks: row.remarks,
      img: row.img || "",
      vendor1Name: row.vendor1Name || "",
      vendor1Rate: row.vendor1Rate ?? "",
      vendor1Terms: row.vendor1Terms || "",
      vendor1DeliveryDate: row.vendor1DeliveryDate || "",
      vendor1WarrantyType: row.vendor1WarrantyType || "",
      vendor1WarrantyFrom: row.vendor1WarrantyFrom || "",
      vendor1WarrantyTo: row.vendor1WarrantyTo || "",
      vendor1Attachment: row.vendor1Attachment || "",
      vendor2Name: row.vendor2Name || "",
      vendor2Rate: row.vendor2Rate ?? "",
      vendor2Terms: row.vendor2Terms || "",
      vendor2DeliveryDate: row.vendor2DeliveryDate || "",
      vendor2WarrantyType: row.vendor2WarrantyType || "",
      vendor2WarrantyFrom: row.vendor2WarrantyFrom || "",
      vendor2WarrantyTo: row.vendor2WarrantyTo || "",
      vendor2Attachment: row.vendor2Attachment || "",
      vendor3Name: row.vendor3Name || "",
      vendor3Rate: row.vendor3Rate ?? "",
      vendor3Terms: row.vendor3Terms || "",
      vendor3DeliveryDate: row.vendor3DeliveryDate || "",
      vendor3WarrantyType: row.vendor3WarrantyType || "",
      vendor3WarrantyFrom: row.vendor3WarrantyFrom || "",
      vendor3WarrantyTo: row.vendor3WarrantyTo || "",
      vendor3Attachment: row.vendor3Attachment || "",
      purchaser: row.purchaser || null,
    },
  };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams: params } = new URL(request.url);
    const tab = params.get("tab") === "history" ? "completed" : "pending";
    const page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(params.get("pageSize") || "25", 10) || 25));
    const indentFilter = params.get("indentFilter") || "no_filter";
    const feedParams = feedFilterParams(params);

    const { data: countsRow, error: countsError } = await supabase
      .rpc("pfms_update_3_vendors_counts", feedParams)
      .single();
    if (countsError) throw countsError;

    const pendingCount = Number((countsRow as any)?.pending_count) || 0;
    const historyCount = Number((countsRow as any)?.history_count) || 0;

    if (params.get("counts") === "true") {
      return NextResponse.json({ success: true, pendingCount, historyCount });
    }

    const { data: rows, error } = await supabase.rpc("pfms_update_3_vendors_page", {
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
      totalCount: tab === "pending" ? pendingCount : historyCount,
      pendingCount,
      historyCount,
    });
  } catch (error: any) {
    console.error("Error fetching Stage 3 vendors:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action } = body;

    // --- CASE 1: INSERT VENDORS ---
    if (action === "insertVendors") {
      const { idsToProcess, submissionData, bulkVendorData, vendorImageUrls } = body;

      if (!idsToProcess || idsToProcess.length === 0) {
        return NextResponse.json({ success: false, error: "No records to process" }, { status: 400 });
      }

      const unregistered = await findUnregisteredVendors([
        submissionData.vendor1Name, submissionData.vendor2Name, submissionData.vendor3Name,
      ]);
      if (unregistered.length > 0) {
        return NextResponse.json(
          { success: false, error: `Not in Vendor Master, ask an admin to add first: ${unregistered.join(", ")}` },
          { status: 400 }
        );
      }

      // 1. Calculate planned time for negotiation
      const now = getLocalTimestamp();
      const plannedNegotiation = await calculatePlannedTime("negotiation");

      // 2. Insert vendor comparison records
      const vendorsToInsert = idsToProcess.map((recordId: string) => {
        // Robustly parse indentNo and UUID based on UUID's 36-char fixed length
        const recordIndentNo = recordId.length > 36 ? recordId.substring(0, recordId.length - 37) : recordId;

        const v1Bulk = bulkVendorData[1]?.[recordId] || {};
        const v2Bulk = bulkVendorData[2]?.[recordId] || {};
        const v3Bulk = bulkVendorData[3]?.[recordId] || {};

        return {
          id: randomUUID(),
          indentNo: recordIndentNo,
          vendor1Name: submissionData.vendor1Name || null,
          vendor1Rate: v1Bulk.rate !== undefined && v1Bulk.rate !== "" ? parseFloat(v1Bulk.rate) : (submissionData.vendor1Rate ? parseFloat(submissionData.vendor1Rate) : null),
          vendor1Terms: v1Bulk.terms || submissionData.vendor1Terms || null,
          vendor1DeliveryDate: v1Bulk.deliveryDate || submissionData.vendor1DeliveryDate || null,
          vendor1Attachment: vendorImageUrls[0] || null,

          vendor2Name: submissionData.vendor2Name || null,
          vendor2Rate: v2Bulk.rate !== undefined && v2Bulk.rate !== "" ? parseFloat(v2Bulk.rate) : (submissionData.vendor2Rate ? parseFloat(submissionData.vendor2Rate) : null),
          vendor2Terms: v2Bulk.terms || submissionData.vendor2Terms || null,
          vendor2DeliveryDate: v2Bulk.deliveryDate || submissionData.vendor2DeliveryDate || null,
          vendor2Attachment: vendorImageUrls[1] || null,

          vendor3Name: submissionData.vendor3Name || null,
          vendor3Rate: v3Bulk.rate !== undefined && v3Bulk.rate !== "" ? parseFloat(v3Bulk.rate) : (submissionData.vendor3Rate ? parseFloat(submissionData.vendor3Rate) : null),
          vendor3Terms: v3Bulk.terms || submissionData.vendor3Terms || null,
          vendor3DeliveryDate: v3Bulk.deliveryDate || submissionData.vendor3DeliveryDate || null,
          vendor3Attachment: vendorImageUrls[2] || null,

          plannedNegotiation,
          timestamp: now,
          createdAt: now,
          updatedAt: now
        };
      });

      const { error: insertError } = await supabase
        .from("pfms_update-3-vendors")
        .insert(vendorsToInsert);

      if (insertError) throw insertError;

      return NextResponse.json({ success: true });
    }

    // --- CASE 1.5: EDIT HISTORY (admin-only, cascades to Negotiation + PO Entry) ---
    if (action === "editHistory") {
      const { indentNo, vendor1Name, vendor1Rate, vendor1Terms, vendor2Name, vendor2Rate, vendor2Terms, vendor3Name, vendor3Rate, vendor3Terms } = body;

      if (!indentNo) {
        return NextResponse.json({ success: false, error: "Missing indentNo" }, { status: 400 });
      }

      const { data: existing, error: fetchError } = await supabase
        .from("pfms_update-3-vendors")
        .select("*")
        .eq("indentNo", indentNo)
        .maybeSingle();
      if (fetchError) throw fetchError;
      if (!existing) {
        return NextResponse.json({ success: false, error: `No vendor record found for indent ${indentNo}` }, { status: 404 });
      }

      const unregistered = await findUnregisteredVendors([
        vendor1Name ?? existing.vendor1Name,
        vendor2Name ?? existing.vendor2Name,
        vendor3Name ?? existing.vendor3Name,
      ]);
      if (unregistered.length > 0) {
        return NextResponse.json(
          { success: false, error: `Not in Vendor Master, ask an admin to add first: ${unregistered.join(", ")}` },
          { status: 400 }
        );
      }

      const now = getLocalTimestamp();

      const { error: updateError } = await supabase
        .from("pfms_update-3-vendors")
        .update({
          vendor1Name: vendor1Name ?? existing.vendor1Name,
          vendor1Rate: vendor1Rate !== undefined ? parseFloat(vendor1Rate) || null : existing.vendor1Rate,
          vendor1Terms: vendor1Terms ?? existing.vendor1Terms,
          vendor2Name: vendor2Name ?? existing.vendor2Name,
          vendor2Rate: vendor2Rate !== undefined ? parseFloat(vendor2Rate) || null : existing.vendor2Rate,
          vendor2Terms: vendor2Terms ?? existing.vendor2Terms,
          vendor3Name: vendor3Name ?? existing.vendor3Name,
          vendor3Rate: vendor3Rate !== undefined ? parseFloat(vendor3Rate) || null : existing.vendor3Rate,
          vendor3Terms: vendor3Terms ?? existing.vendor3Terms,
          updatedAt: now,
        })
        .eq("indentNo", indentNo);
      if (updateError) throw updateError;

      // ---- Cascade: figure out which vendor slot (if any) was the one selected in Negotiation ----
      const { data: negotiation } = await supabase
        .from("pfms_negotiation")
        .select("selectedVendorName")
        .eq("indentNo", indentNo)
        .maybeSingle();

      if (negotiation?.selectedVendorName) {
        const selected = negotiation.selectedVendorName;
        let newRate: number | null = null;
        let newSelectedName: string | null = null;

        if (selected === existing.vendor1Name) {
          newRate = vendor1Rate !== undefined ? parseFloat(vendor1Rate) || null : existing.vendor1Rate;
          newSelectedName = vendor1Name ?? existing.vendor1Name;
        } else if (selected === existing.vendor2Name) {
          newRate = vendor2Rate !== undefined ? parseFloat(vendor2Rate) || null : existing.vendor2Rate;
          newSelectedName = vendor2Name ?? existing.vendor2Name;
        } else if (selected === existing.vendor3Name) {
          newRate = vendor3Rate !== undefined ? parseFloat(vendor3Rate) || null : existing.vendor3Rate;
          newSelectedName = vendor3Name ?? existing.vendor3Name;
        }

        // Keep Negotiation's selectedVendorName in sync if that vendor's name was renamed
        if (newSelectedName && newSelectedName !== selected) {
          await supabase
            .from("pfms_negotiation")
            .update({ selectedVendorName: newSelectedName, updatedAt: now })
            .eq("indentNo", indentNo);
        }

        // Cascade the new rate into PO Entry's Basic/Total Value, if a PO already exists
        if (newRate !== null) {
          const { data: poRow } = await supabase
            .from("pfms_po-entry")
            .select("poNumber, basicValue, totalWithTax, gst, pkgAmount, pkgGST")
            .eq("indentNo", indentNo)
            .maybeSingle();

          if (poRow) {
            // Same quantity PO Entry itself used to compute basicValue at creation time
            // (see po-entry.tsx: `quantity: approval.approvedQty`) — not
            // pfms_indent_generation.quantity, the original *requested* qty, which can
            // differ from what was actually approved.
            const { data: approvalRow } = await supabase
              .from("pfms_indent-approval")
              .select("approvedQty")
              .eq("indentNo", indentNo)
              .maybeSingle();

            const quantity = parseFloat(approvalRow?.approvedQty) || 0;

            // Recompute totalWithTax from the current GST%, the same formula PO Entry's own
            // create/edit flows use, instead of carrying forward the old absolute tax
            // amount (`oldTotalWithTax - oldBasicValue`). That old approach silently drifted
            // from basicValue * (1 + gst%) whenever this cascade fired — see IN-2149A, whose
            // totalWithTax was found overstated by ~₹1681 for exactly this reason.
            const gstStr = String(poRow.gst || "").replace("%", "").trim();
            const gstRate = (parseFloat(gstStr) || 0) / 100;
            const pkgAmount = parseFloat(poRow.pkgAmount) || 0;
            const pkgGstStr = String(poRow.pkgGST || "").replace("%", "").trim();
            const pkgGstRate = (parseFloat(pkgGstStr) || 0) / 100;

            // pkgAmount is stored as the *full* shared packaging/forwarding charge on every
            // item row of the same PO (see po-entry.tsx's Bulk PO form), not this item's
            // divided share — count how many indents share this poNumber to divide it back
            // down, same as `getPkgTotals`'s perItemPkgTotal at creation time.
            let siblingCount = 1;
            if (poRow.poNumber) {
              const { count } = await supabase
                .from("pfms_po-entry")
                .select("id", { count: "exact", head: true })
                .eq("poNumber", poRow.poNumber);
              siblingCount = count && count > 0 ? count : 1;
            }
            const perItemPkgTotal = (pkgAmount * (1 + pkgGstRate)) / siblingCount;

            const newBasicValue = parseFloat((newRate * quantity).toFixed(2));
            const newTotalWithTax = parseFloat(
              (newBasicValue * (1 + gstRate) + perItemPkgTotal).toFixed(2)
            );

            await supabase
              .from("pfms_po-entry")
              .update({
                basicValue: newBasicValue,
                totalWithTax: newTotalWithTax,
                updatedAt: now,
              })
              .eq("indentNo", indentNo);
          }
        }
      }

      return NextResponse.json({ success: true });
    }

    // NOTE: the old "saveNewVendors" action (inline catalog creation from this stage) has
    // been removed on purpose — new vendors now only ever enter pfms_vendor-master through
    // the Master page's addVendor/updateVendor actions, which run the duplicate-name/code check.

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("Error in update-3-vendors API:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
