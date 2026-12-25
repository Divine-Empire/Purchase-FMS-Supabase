import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/utils/supabase/server";
import { ltoSupabase } from "@/utils/supabase/lto-server";
import { randomUUID } from "crypto";
import { calculatePlannedTime, getLocalTimestamp } from "@/app/api/helper/plannedCalculator";
import { canViewPurchaserRecord } from "@/lib/utils";
import { callOtp } from "@/lib/otp-link";

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function mapRpcRow(r: any) {
  const hasPOEntry = r.status === "completed";
  return {
    id: r.id,
    dbId: r.db_id,
    rowIndex: null,
    stage: 5,
    status: r.status,
    createdAt: r.createdAt,
    history: hasPOEntry ? [{ stage: 5, date: r.actual4 || r.createdAt, data: {} }] : [],
    data: {
      indentNumber: r.indentNumber,
      timestamp: r.timestamp || r.createdAt,
      itemName: r.itemName || "",
      itemCode: r.itemCode || "",
      quantity: r.quantity || 0,
      planned4: r.planned4,
      actual4: hasPOEntry ? r.actual4 : null,
      delay4: null,

      approvedBy: r.approvedBy || "",
      selectedVendor: r.selectedVendor || "",
      finalApprovedBy: r.finalApprovedBy || "",
      negotiationRemarks: r.negotiationRemarks || "",

      vendor1Name: r.vendor1Name || "",
      vendor1Rate: r.vendor1Rate ?? "",
      vendor1Terms: r.vendor1Terms || "",
      vendor1DeliveryDate: r.vendor1DeliveryDate || "",
      vendor1WarrantyType: r.vendor1WarrantyType || "",
      vendor1Attachment: r.vendor1Attachment || "",

      vendor2Name: r.vendor2Name || "",
      vendor2Rate: r.vendor2Rate ?? "",
      vendor2Terms: r.vendor2Terms || "",
      vendor2DeliveryDate: r.vendor2DeliveryDate || "",
      vendor2WarrantyType: r.vendor2WarrantyType || "",
      vendor2Attachment: r.vendor2Attachment || "",

      vendor3Name: r.vendor3Name || "",
      vendor3Rate: r.vendor3Rate ?? "",
      vendor3Terms: r.vendor3Terms || "",
      vendor3DeliveryDate: r.vendor3DeliveryDate || "",
      vendor3WarrantyType: r.vendor3WarrantyType || "",
      vendor3Attachment: r.vendor3Attachment || "",

      poNumber: hasPOEntry ? (r.poNumber || "") : "",
      basicValue: hasPOEntry ? (r.basicValue ?? "") : "",
      totalWithTax: hasPOEntry ? (r.totalWithTax ?? "") : "",
      poTotal: hasPOEntry ? (r.poTotal ?? null) : null,
      hsn: hasPOEntry ? (r.hsn || "") : "",
      poCopy: hasPOEntry ? (r.poCopy || "") : "",
      gst: hasPOEntry ? (r.gst || "") : "",
      pkgAmount: hasPOEntry ? (r.pkgAmount ?? "") : "",
      pkgGST: hasPOEntry ? (r.pkgGST || "") : "",
      estimatedFollowUpVendor: hasPOEntry ? (r.estimatedFollowUpVendor || null) : null,
      remarksFollowUpVendor: hasPOEntry ? (r.remarksFollowUpVendor || "") : "",
      purchaser: r.purchaser || null,
      warehouseLocation: r.warehouseLocation || "",
    },
  };
}

// Server-paginated via pfms_po_entry_page / pfms_po_entry_counts RPCs.
// Also serves ?poNumber=... for the admin History PO-group edit modal.
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const tabParam = searchParams.get("tab") === "history" ? "history" : "pending";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(searchParams.get("pageSize") || "25", 10) || 25));
    const search = (searchParams.get("search") || "").trim();
    const escapedSearch = search ? escapeLike(search) : "";
    const locationFilter = searchParams.get("location") || "All";
    const sortDesc = searchParams.get("sort") === "desc";
    const role = searchParams.get("role");
    const records = searchParams.get("records") || "ALL";

    // PO form HSN prefill: item name -> HSN of its common item (lto_item_commons).
    const hsnFor = searchParams.getAll("hsnFor");
    if (hsnFor.length > 0) {
      const { data: items, error: hsnError } = await ltoSupabase
        .from("lto_items")
        .select("item_name, lto_item_commons(hsn_code)")
        .in("item_name", hsnFor);
      if (hsnError) throw hsnError;
      const hsn: Record<string, string> = {};
      for (const i of (items || []) as any[]) {
        const code = i.lto_item_commons?.hsn_code?.trim();
        if (code) hsn[i.item_name] = code;
      }
      return NextResponse.json({ success: true, hsn });
    }

    // PO form duplicate warning: same PO Number ignoring case, spaces and symbols.
    const checkPo = searchParams.get("checkPo");
    if (checkPo !== null) {
      const chars = checkPo.toLowerCase().replace(/[^a-z0-9]/g, "").split("");
      if (chars.length === 0) return NextResponse.json({ success: true, matches: [] });
      const sep = "[^a-z0-9]*";
      const { data: dupRows, error: dupError } = await supabase
        .from("pfms_po-entry")
        .select("poNumber")
        .filter("poNumber", "imatch", `^${sep}${chars.join(sep)}${sep}$`);
      if (dupError) throw dupError;
      return NextResponse.json({ success: true, matches: [...new Set((dupRows || []).map((r: any) => r.poNumber))] });
    }

    // Admin History-edit tool: every indent sharing one PO Number, with enough context
    // (approvedQty, selected vendor + its Update-3-Vendors rate) to edit Basic Value/GST%
    // per item and cascade the resulting rate back into Update-3-Vendors — see
    // "editHistoryGroup" below.
    const poNumberParam = searchParams.get("poNumber");
    if (poNumberParam) {
      const { data: poRows, error: poError } = await supabase
        .from("pfms_po-entry")
        .select("*")
        .eq("poNumber", poNumberParam);
      if (poError) throw poError;
      if (!poRows || poRows.length === 0) {
        return NextResponse.json({ success: false, error: "No PO Entry rows found for that PO Number" }, { status: 404 });
      }

      const indentNos = poRows.map((r: any) => r.indentNo);
      const { data: indentRows, error: indentErr } = await supabase
        .from("pfms_indent_generation")
        .select(`
          indentNo, itemName,
          approval:pfms_indent-approval(approvedQty),
          negotiation:pfms_negotiation(selectedVendorName),
          update3Vendors:pfms_update-3-vendors(vendor1Name, vendor1Rate, vendor2Name, vendor2Rate, vendor3Name, vendor3Rate)
        `)
        .in("indentNo", indentNos);
      if (indentErr) throw indentErr;

      const indentByNo = new Map((indentRows || []).map((r: any) => [r.indentNo, r]));

      const groupItems = poRows.map((po: any) => {
        const indentRow = indentByNo.get(po.indentNo) || {};
        const approval = Array.isArray(indentRow.approval) ? (indentRow.approval[0] || {}) : (indentRow.approval || {});
        const negotiation = Array.isArray(indentRow.negotiation) ? (indentRow.negotiation[0] || {}) : (indentRow.negotiation || {});
        const vendors = Array.isArray(indentRow.update3Vendors) ? (indentRow.update3Vendors[0] || {}) : (indentRow.update3Vendors || {});
        const selected = negotiation.selectedVendorName || "";
        let vendorName = "-";
        let vendorRate: number | null = null;
        if (selected === vendors.vendor1Name) { vendorName = vendors.vendor1Name; vendorRate = vendors.vendor1Rate; }
        else if (selected === vendors.vendor2Name) { vendorName = vendors.vendor2Name; vendorRate = vendors.vendor2Rate; }
        else if (selected === vendors.vendor3Name) { vendorName = vendors.vendor3Name; vendorRate = vendors.vendor3Rate; }

        return {
          indentNo: po.indentNo,
          itemName: indentRow.itemName || "",
          quantity: approval.approvedQty || 0,
          vendorName,
          vendorRate,
          basicValue: po.basicValue,
          gst: po.gst,
          totalWithTax: po.totalWithTax,
        };
      });

      return NextResponse.json({
        success: true,
        poNumber: poNumberParam,
        poCopy: poRows[0].poCopy || "",
        pkgAmount: poRows[0].pkgAmount || "",
        pkgGST: poRows[0].pkgGST || "",
        items: groupItems,
      });
    }

    const [countsRes, pageRes] = await Promise.all([
      supabase.rpc("pfms_po_entry_counts", {
        p_role: role,
        p_access: records,
        p_location: locationFilter,
        p_search: escapedSearch || null,
      }),
      supabase.rpc("pfms_po_entry_page", {
        p_tab: tabParam === "history" ? "completed" : "pending",
        p_role: role,
        p_access: records,
        p_location: locationFilter,
        p_search: escapedSearch || null,
        p_sort_desc: sortDesc,
        p_limit: pageSize,
        p_offset: (page - 1) * pageSize,
      }),
    ]);

    if (countsRes.error) throw countsRes.error;
    if (pageRes.error) throw pageRes.error;

    const countsRow = Array.isArray(countsRes.data) ? countsRes.data[0] : countsRes.data;
    const pendingCount = Number(countsRow?.pending_count || 0);
    const historyCount = Number(countsRow?.history_count || 0);
    const rows = (pageRes.data || [])
      .map(mapRpcRow)
      .filter((row: any) => canViewPurchaserRecord(row.data.purchaser, records, role));

    return NextResponse.json({
      success: true,
      data: rows,
      totalCount: tabParam === "history" ? historyCount : pendingCount,
      pendingCount,
      historyCount,
    });
  } catch (error: any) {
    console.error("Error fetching PO entries:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action } = body;

    // Edit an already-completed PO Entry record (admin-only, from the History tab).
    // These are leaf-level values — nothing downstream reads them live, so no cascade needed.
    if (action === "editHistory") {
      const { indentNo, poNumber, poCopy, basicValue, totalWithTax } = body;

      if (!indentNo) {
        return NextResponse.json({ success: false, error: "Missing indentNo" }, { status: 400 });
      }

      const now = getLocalTimestamp();
      const { error: updateError } = await supabase
        .from("pfms_po-entry")
        .update({
          poNumber: poNumber !== undefined ? poNumber : undefined,
          poCopy: poCopy !== undefined ? poCopy : undefined,
          basicValue: basicValue !== undefined ? parseFloat(basicValue) || 0 : undefined,
          totalWithTax: totalWithTax !== undefined ? parseFloat(totalWithTax) || 0 : undefined,
          updatedAt: now,
        })
        .eq("indentNo", indentNo);

      if (updateError) throw updateError;
      return NextResponse.json({ success: true });
    }

    // Edit every indent under one PO Number at once (admin-only, from the History tab) —
    // mirrors the original Bulk PO creation form. Basic Value/GST% are per-item; Pkg
    // Amount/Pkg GST%/PO Copy are shared across the whole PO (same as at creation time).
    // Basic Value changes cascade into Update-3-Vendors' rate for that indent's selected
    // vendor (rate = basicValue / approvedQty), so the two stay consistent — see the
    // reverse cascade (rate -> basicValue) in app/api/update-3-vendors/route.ts.
    if (action === "editHistoryGroup") {
      const { poNumber, poCopy, pkgAmount, pkgGST, items } = body;

      if (!poNumber || !Array.isArray(items) || items.length === 0) {
        return NextResponse.json({ success: false, error: "Missing poNumber or items" }, { status: 400 });
      }

      const now = getLocalTimestamp();
      const pkgAmountNum = parseFloat(pkgAmount) || 0;
      const pkgGstRate = (parseFloat(String(pkgGST || "").replace("%", "").trim()) || 0) / 100;
      const perItemPkgTotal = (pkgAmountNum * (1 + pkgGstRate)) / items.length;

      for (const item of items) {
        const { indentNo, basicValue, gst } = item;
        if (!indentNo) continue;

        const basicValueNum = parseFloat(basicValue) || 0;
        const gstRate = (parseFloat(String(gst || "").replace("%", "").trim()) || 0) / 100;
        const totalWithTax = parseFloat((basicValueNum * (1 + gstRate) + perItemPkgTotal).toFixed(2));

        const { error: poUpdateError } = await supabase
          .from("pfms_po-entry")
          .update({
            basicValue: basicValueNum,
            gst,
            totalWithTax,
            pkgAmount: pkgAmountNum || null,
            pkgGST: pkgGST || null,
            poCopy: poCopy !== undefined ? poCopy : undefined,
            updatedAt: now,
          })
          .eq("indentNo", indentNo);
        if (poUpdateError) throw poUpdateError;

        // Cascade: keep Update-3-Vendors' rate for the selected vendor consistent with the
        // new Basic Value (rate = basicValue / approvedQty).
        const { data: approvalRow } = await supabase
          .from("pfms_indent-approval")
          .select("approvedQty")
          .eq("indentNo", indentNo)
          .maybeSingle();
        const quantity = parseFloat(approvalRow?.approvedQty) || 0;
        if (quantity <= 0) continue;
        const newRate = parseFloat((basicValueNum / quantity).toFixed(2));

        const { data: negotiation } = await supabase
          .from("pfms_negotiation")
          .select("selectedVendorName")
          .eq("indentNo", indentNo)
          .maybeSingle();
        if (!negotiation?.selectedVendorName) continue;

        const { data: vendorsRow } = await supabase
          .from("pfms_update-3-vendors")
          .select("vendor1Name, vendor2Name, vendor3Name")
          .eq("indentNo", indentNo)
          .maybeSingle();
        if (!vendorsRow) continue;

        const selected = negotiation.selectedVendorName;
        let rateColumn: string | null = null;
        if (selected === vendorsRow.vendor1Name) rateColumn = "vendor1Rate";
        else if (selected === vendorsRow.vendor2Name) rateColumn = "vendor2Rate";
        else if (selected === vendorsRow.vendor3Name) rateColumn = "vendor3Rate";

        if (rateColumn) {
          const { error: vendorUpdateError } = await supabase
            .from("pfms_update-3-vendors")
            .update({ [rateColumn]: newRate, updatedAt: now })
            .eq("indentNo", indentNo);
          if (vendorUpdateError) throw vendorUpdateError;
        }
      }

      return NextResponse.json({ success: true });
    }

    if (action === "insertPOEntry") {
      const { poNumber, poCopy, pkgAmount, pkgGST, records } = body;

      if (!records || records.length === 0) {
        return NextResponse.json({ success: false, error: "No records to process" }, { status: 400 });
      }

      // 1. Calculate planned time for follow-up-vendor
      const now = getLocalTimestamp();
      const plannedFollowUpVendor = await calculatePlannedTime("follow-up-vendor");

      // 2. Prepare PO entry records
      const poEntriesToInsert = records.map((item: any) => {
        // Robustly parse indentNo and UUID based on UUID's 36-char fixed length
        const recordId = item.recordId;
        const recordIndentNo = recordId.length > 36 ? recordId.substring(0, recordId.length - 37) : recordId;

        return {
          id: randomUUID(),
          indentNo: recordIndentNo,
          poNumber,
          basicValue: parseFloat(item.basicValue) || 0,
          totalWithTax: parseFloat(item.totalWithTax) || 0,
          hsn: item.hsn || null,
          poCopy: poCopy || null,
          gst: item.gst || null,
          pkgAmount: parseFloat(pkgAmount) || null,
          pkgGST: pkgGST || null,
          plannedFollowUpVendor,
          timestamp: now,
          createdAt: now,
          updatedAt: now
        };
      });

      const { error: insertError } = await supabase
        .from("pfms_po-entry")
        .insert(poEntriesToInsert);

      if (insertError) throw insertError;

      // 3. Optional: Update poNumber in indent-generation as metadata reference
      for (const item of records) {
        const recordId = item.recordId;
        const recordIndentNo = recordId.length > 36 ? recordId.substring(0, recordId.length - 37) : recordId;
        await supabase
          .from("pfms_indent_generation")
          .update({
            remarks: `PO Entry done: ${poNumber}`, // or keep legacy column PO No. sync if needed
            updatedAt: now
          })
          .eq("indentNo", recordIndentNo);
      }

      // Backfill an entered/changed HSN to the item master (shared by the Basic/Lite/UT siblings).
      // The PO is already saved, so a failure is reported back, not thrown.
      let hsnError: string | null = null;
      for (const item of records) {
        const hsn = String(item.hsn || "").trim();
        if (!hsn || !item.itemName) continue;
        const { data: row, error: findError } = await ltoSupabase
          .from("lto_items")
          .select("common_uuid, lto_item_commons(hsn_code)")
          .eq("item_name", item.itemName)
          .maybeSingle();
        const { common_uuid, lto_item_commons } = (row || {}) as any;
        let error = findError;
        if (common_uuid && lto_item_commons?.hsn_code !== hsn) {
          ({ error } = await ltoSupabase
            .from("lto_item_commons")
            .update({ hsn_code: hsn, updated_at: new Date().toISOString(), updated_by: body.by || "pfms-po-entry" })
            .eq("uuid", common_uuid));
        }
        if (error) {
          console.error("HSN backfill failed:", item.itemName, error);
          hsnError = error.message;
        }
      }

      // OTP orders this PO covers (ticked in the PO form). The PO is already saved, so an OTP
      // failure is reported back, not thrown: the purchaser sees it and the PO stays intact.
      // pfms_indent_no = the PO line's own indent, which OTP later asks status for.
      const otpRows = (Array.isArray(body.otpAllocations) ? body.otpAllocations : []).map((a: any) => ({
        indent_creation_id: a.indentCreationId,
        item_name: a.itemName,
        item_code: a.itemCode || null,
        qty: Number(a.qty),
        pfms_indent_no: a.recordId.length > 36 ? a.recordId.substring(0, a.recordId.length - 37) : a.recordId,
      }));
      if (otpRows.length === 0) return NextResponse.json({ success: true, hsnError });
      const otp = await callOtp({ body: { poNumber, by: body.by || null, rows: otpRows } });
      return NextResponse.json({ success: true, hsnError, otpLinked: otp.ok ? otpRows.length : 0, otpError: otp.ok ? null : otp.error });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("Error in PO entry API:", error);
    return NextResponse.json({ success: false, error: error.message || "Request failed" }, { status: 500 });
  }
}
