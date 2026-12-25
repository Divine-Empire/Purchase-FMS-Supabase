"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  FileText,
  Upload,
  X,
  Loader2,
  ClipboardList,
  History,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import BackgroundSyncBanner from "@/components/background-sync-banner";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
import PoEntryPending from "./po-entry-pending";
import PoEntryHistory from "./po-entry-history";

const PENDING_COLUMNS = [
  { key: "indentNumber", label: "Indent-No" },
  { key: "planned4", label: "Planned" },
  { key: "itemName", label: "Item" },
  { key: "quantity", label: "Qty" },
  { key: "vendor", label: "Vendor" },
  { key: "rate", label: "Rate" },
  { key: "terms", label: "Payment Terms" },
  { key: "delivery", label: "Exp. Delivery" },
  { key: "warranty", label: "Warranty" },
  { key: "attachment", label: "Attachment" },
  { key: "approvedBy", label: "Approved By" },
] as const;

const HISTORY_COLUMNS = [
  { key: "itemDetails", label: "Item Details" },
  { key: "planned4", label: "Planned" },
  { key: "actual4", label: "Actual" },
  { key: "delay", label: "Delay" },
  { key: "vendorInfo", label: "Vendor Info" },
  { key: "termsDelivery", label: "Terms & Delivery" },
  { key: "warrantyQuot", label: "Warranty/Quot." },
  { key: "approvedBy", label: "Approved By" },
  { key: "poDetails", label: "PO Details (Incl. HSN)" },
  { key: "financials", label: "Financials (Incl. GST%)" },
  { key: "totalAmount", label: "Total Amount" },
] as const;

const PAYMENT_TERMS_LIST = [
  { value: "15", label: "15 days" },
  { value: "30", label: "30 days" },
  { value: "60", label: "60 days" },
  { value: "90", label: "90 days" },
  { value: "advance", label: "Advance" },
  { value: "PI", label: "PI (Proforma Invoice)" },
];

export default function Stage5() {
  const { role, records: recordsAccess, user } = useAuth();
  const isAdmin = role?.toUpperCase() === "ADMIN";
  const [open, setOpen] = useState(false);

  // Admin-only History edit modal — mirrors the Bulk PO creation form: every indent
  // sharing the clicked record's PO Number opens together, Basic Value/GST% are edited
  // per item, and Pkg Amount/Pkg GST%/PO Copy are shared across the whole group. Editing
  // Basic Value cascades into Update-3-Vendors' rate (rate = basicValue / approvedQty).
  const [openEditModal, setOpenEditModal] = useState(false);
  const [isLoadingEditGroup, setIsLoadingEditGroup] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editGroupPoNumber, setEditGroupPoNumber] = useState("");
  const [editGroupItems, setEditGroupItems] = useState<Array<{
    indentNo: string;
    itemName: string;
    quantity: number;
    vendorName: string;
    vendorRate: number | null;
    basicValue: string;
    gst: string;
  }>>([]);
  const [editGroupPkgAmount, setEditGroupPkgAmount] = useState("");
  const [editGroupPkgGST, setEditGroupPkgGST] = useState("");
  const [editGroupPoCopy, setEditGroupPoCopy] = useState<File | string | null>(null);

  const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>([]);
  const [selectedRecordsMap, setSelectedRecordsMap] = useState<Map<string, any>>(new Map());
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");
  const [bulkFormData, setBulkFormData] = useState<Record<string, any>>({});

  const [pendingRows, setPendingRows] = useState<any[]>([]);
  const [historyRows, setHistoryRows] = useState<any[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [historyCount, setHistoryCount] = useState(0);
  const [pendingPage, setPendingPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [pendingPageSize, setPendingPageSize] = useState(25);
  const [historyPageSize, setHistoryPageSize] = useState(25);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // OTP orders still waiting for the items in this PO (null = loading). otpPick: ticked rows,
  // key "recordId|indentCreationId|item name" -> qty this PO line covers for that order.
  const [otpDemand, setOtpDemand] = useState<any[] | null>([]);
  const [otpDemandError, setOtpDemandError] = useState<string | null>(null);
  const [otpPick, setOtpPick] = useState<Record<string, string>>({});
  const otpKey = (recordId: string, d: any) => `${recordId}|${d.indentCreationId}|${d.itemName}`;
  const otpMatches = (record: any, d: any) =>
    (!!d.itemCode && String(record?.data?.itemCode || "").trim().toLowerCase() === d.itemCode.trim().toLowerCase()) ||
    String(record?.data?.itemName || "").trim().toLowerCase() === d.itemName.trim().toLowerCase();
  const otpSelectedFor = (recordId: string) =>
    Object.entries(otpPick)
      .filter(([k]) => k.startsWith(`${recordId}|`))
      .reduce((sum, [, q]) => sum + (Number(q) || 0), 0);

  // Shared fields for bulk PO
  const [commonPONumber, setCommonPONumber] = useState("");
  const [commonPOCopy, setCommonPOCopy] = useState<File | null>(null);

  // Duplicate PO Number warning (does not block submit).
  const debouncedPONumber = useDebounce(commonPONumber.trim(), 400);
  const [poDup, setPoDup] = useState<{ query: string; matches: string[] }>({ query: "", matches: [] });
  useEffect(() => {
    if (!open || !debouncedPONumber) return;
    const controller = new AbortController();
    fetch(`/api/po-entry?checkPo=${encodeURIComponent(debouncedPONumber)}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => setPoDup({ query: debouncedPONumber, matches: json.matches || [] }))
      .catch((e) => {
        if (e.name !== "AbortError") console.error("PO duplicate check failed:", e);
      });
    return () => controller.abort();
  }, [open, debouncedPONumber]);
  // Hide a result that no longer matches what is typed.
  const poDupMatches = poDup.query === commonPONumber.trim() ? poDup.matches : [];

  // Shared Packaging/Forwarding fields
  const [commonPkgAmount, setCommonPkgAmount] = useState("");
  const [commonPkgGST, setCommonPkgGST] = useState("");

  const getPkgTotals = (pkgAmount: string, pkgGST: string, count: number) => {
    const base = parseFloat(pkgAmount) || 0;
    let gstRate = 0;
    if (pkgGST === "5%") gstRate = 0.05;
    if (pkgGST === "12%") gstRate = 0.12;
    if (pkgGST === "18%") gstRate = 0.18;
    if (pkgGST === "28%") gstRate = 0.28;
    const totalPkg = base + base * gstRate;
    const perItemPkgTotal = count > 0 ? totalPkg / count : 0;
    const perItemPkgBase = count > 0 ? base / count : 0;
    return { totalPkg, perItemPkgTotal, perItemPkgBase };
  };

  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearch = useDebounce(searchTerm, 400);
  const [indentFilter, setIndentFilter] = useState<"no_filter" | "increasing" | "decreasing">("no_filter");
  const warehouseOptions = useWarehouseOptions();
  const [locationFilter, setLocationFilter] = useState("All");
  const [filterDialogOpen, setFilterDialogOpen] = useState(false);
  const activeFilterCount = (indentFilter !== "no_filter" ? 1 : 0) + (locationFilter !== "All" ? 1 : 0);

  const pendingColumnPanel = useColumnVisibility("pfms_po_entry_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_po_entry_cols_history", HISTORY_COLUMNS);
  const columnPanel = activeTab === "pending" ? pendingColumnPanel : historyColumnPanel;
  const visiblePendingColumnsList = useMemo(
    () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
    [pendingColumnPanel.visible]
  );
  const visibleHistoryColumnsList = useMemo(
    () => HISTORY_COLUMNS.filter((c) => historyColumnPanel.visible[c.key] !== false),
    [historyColumnPanel.visible]
  );

  useEffect(() => {
    setPendingPage(1);
    setHistoryPage(1);
  }, [debouncedSearch, locationFilter, indentFilter]);

  useEffect(() => {
    const page = activeTab === "pending" ? pendingPage : historyPage;
    const pageSize = activeTab === "pending" ? pendingPageSize : historyPageSize;
    const controller = new AbortController();
    setIsLoading(true);

    const qs = new URLSearchParams({
      tab: activeTab,
      page: String(page),
      pageSize: String(pageSize),
      sort: indentFilter === "decreasing" ? "desc" : "asc",
      location: locationFilter,
    });
    if (debouncedSearch) qs.set("search", debouncedSearch);
    if (role) qs.set("role", role);
    if (recordsAccess) qs.set("records", recordsAccess);

    fetch(`/api/po-entry?${qs.toString()}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) {
          toast.error(json.error || "Failed to load PO entries");
          return;
        }
        if (activeTab === "pending") setPendingRows(json.data || []);
        else setHistoryRows(json.data || []);
        setPendingCount(json.pendingCount || 0);
        setHistoryCount(json.historyCount || 0);
      })
      .catch((e) => {
        if (e.name !== "AbortError") {
          console.error("Fetch error Stage 5:", e);
          toast.error("Failed to load PO entries");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });

    return () => controller.abort();
  }, [
    activeTab,
    pendingPage,
    historyPage,
    pendingPageSize,
    historyPageSize,
    debouncedSearch,
    locationFilter,
    indentFilter,
    role,
    recordsAccess,
    refreshNonce,
  ]);

  const refreshData = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  // ---- Admin: edit every indent under a completed record's PO Number ----
  const handleOpenEditHistory = async (record: any) => {
    const poNumber = record.data.poNumber;
    if (!poNumber) {
      toast.error("This record has no PO Number to group by");
      return;
    }
    setOpenEditModal(true);
    setIsLoadingEditGroup(true);
    try {
      const res = await fetch(`/api/po-entry?poNumber=${encodeURIComponent(poNumber)}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to load PO group");

      setEditGroupPoNumber(json.poNumber);
      setEditGroupPoCopy(json.poCopy || null);
      setEditGroupPkgAmount(json.pkgAmount != null && json.pkgAmount !== "" ? String(json.pkgAmount) : "");
      setEditGroupPkgGST(json.pkgGST || "");
      setEditGroupItems(
        (json.items || []).map((it: any) => ({
          ...it,
          basicValue: it.basicValue != null && it.basicValue !== "" ? String(it.basicValue) : "",
          gst: it.gst || "",
        }))
      );
    } catch (err: any) {
      toast.error(err.message || "Failed to load PO group");
      setOpenEditModal(false);
    } finally {
      setIsLoadingEditGroup(false);
    }
  };

  const updateEditGroupItem = (indentNo: string, field: "basicValue" | "gst", value: string) => {
    setEditGroupItems((prev) =>
      prev.map((it) => (it.indentNo === indentNo ? { ...it, [field]: value } : it))
    );
  };

  const previewTotalWithTax = (basicValue: string, gst: string) => {
    const basic = parseFloat(basicValue) || 0;
    const gstRate = (parseFloat(String(gst || "").replace("%", "")) || 0) / 100;
    const { perItemPkgTotal } = getPkgTotals(editGroupPkgAmount, editGroupPkgGST, editGroupItems.length || 1);
    return basic * (1 + gstRate) + perItemPkgTotal;
  };

  const handleSaveEditGroupHistory = async () => {
    setIsSavingEdit(true);
    try {
      let poCopyUrl: string | null = typeof editGroupPoCopy === "string" ? editGroupPoCopy : null;
      if (editGroupPoCopy instanceof File) {
        const fileData = new FormData();
        fileData.append("file", editGroupPoCopy);
        const uploadRes = await fetch("/api/upload-supabase", { method: "POST", body: fileData });
        const uploadJson = await uploadRes.json();
        if (!uploadJson.success) throw new Error(uploadJson.error || "PO Copy upload failed");
        poCopyUrl = uploadJson.url;
      }

      const res = await fetch("/api/po-entry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "editHistoryGroup",
          poNumber: editGroupPoNumber,
          poCopy: poCopyUrl,
          pkgAmount: editGroupPkgAmount,
          pkgGST: editGroupPkgGST,
          items: editGroupItems.map((it) => ({
            indentNo: it.indentNo,
            basicValue: it.basicValue,
            gst: it.gst,
          })),
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to save changes");

      toast.success(`PO ${editGroupPoNumber} updated (${editGroupItems.length} item${editGroupItems.length === 1 ? "" : "s"})`);
      setOpenEditModal(false);
      refreshData();
    } catch (err: any) {
      toast.error(err.message || "Failed to save changes");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const getVendorData = (record: any) => {
    const selName = String(record.data.selectedVendor || "").trim().toLowerCase();
    let idx = 1;
    if (String(record.data.vendor2Name || "").trim().toLowerCase() === selName) idx = 2;
    else if (String(record.data.vendor3Name || "").trim().toLowerCase() === selName) idx = 3;

    return {
      name: record.data[`vendor${idx}Name`] || "-",
      rate: record.data[`vendor${idx}Rate`],
      terms: record.data[`vendor${idx}Terms`],
      delivery: record.data[`vendor${idx}DeliveryDate`],
      warrantyType: record.data[`vendor${idx}WarrantyType`],
      attachment: record.data[`vendor${idx}Attachment`],
      approvedBy: record.data.approvedBy || "Auto-Approved",
    };
  };

  const getSelectedRecord = (id: string) =>
    selectedRecordsMap.get(id) || pendingRows.find((r) => r.id === id);

  const handleOpenBulkForm = () => {
    if (selectedRecordIds.length === 0) return;

    const initialData: Record<string, any> = {};
    const recs: any[] = [];
    selectedRecordIds.forEach((id) => {
      const record = getSelectedRecord(id);
      if (record) recs.push(record);
      const vendorData = record ? getVendorData(record) : { rate: 0 };
      const rate = parseFloat(vendorData.rate) || 0;
      const quantity = parseFloat(record?.data?.quantity) || 0;
      const basicValue = (rate * quantity).toFixed(2);

      initialData[id] = {
        basicValue,
        totalWithTax: basicValue,
        hsn: "",
        gst: "",
      };
    });
    setBulkFormData(initialData);
    setCommonPONumber("");
    setCommonPOCopy(null);
    setCommonPkgAmount("");
    setCommonPkgGST("");
    setOpen(true);

    // Prefill HSN from the item master; never overwrite what the user already typed.
    const hsnQuery = new URLSearchParams(recs.map((r) => ["hsnFor", r.data.itemName]));
    fetch(`/api/po-entry?${hsnQuery}`)
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) return;
        setBulkFormData((prev) => {
          const next = { ...prev };
          for (const r of recs) {
            const hsn = json.hsn[r.data.itemName];
            if (hsn && next[r.id] && !next[r.id].hsn) next[r.id] = { ...next[r.id], hsn };
          }
          return next;
        });
      })
      .catch((err) => console.error("HSN prefill failed:", err));

    // Load OTP orders waiting for these items; an order whose own PFMS indent is this
    // PO line comes pre-ticked with its full pending qty.
    setOtpPick({});
    setOtpDemand(null);
    setOtpDemandError(null);
    const q = new URLSearchParams({
      codes: recs.map((r) => r.data.itemCode).filter(Boolean).join(","),
      names: recs.map((r) => r.data.itemName).filter(Boolean).join("|"),
    });
    fetch(`/api/otp-link?${q}`)
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) throw new Error(json.error || "Could not load OTP orders");
        const rows: any[] = json.data || [];
        const pick: Record<string, string> = {};
        const used = new Set<string>();
        for (const r of recs) {
          for (const d of rows) {
            const id = `${d.indentCreationId}|${d.itemName}`;
            if (!used.has(id) && otpMatches(r, d) && (d.ownIndentNos || []).includes(r.data.indentNumber)) {
              pick[otpKey(r.id, d)] = String(d.pending);
              used.add(id);
            }
          }
        }
        setOtpDemand(rows);
        setOtpPick(pick);
      })
      .catch((err) => {
        setOtpDemand([]);
        setOtpDemandError(err.message);
      });
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedRecordIds.length === 0) return;

    if (!commonPONumber.trim()) {
      toast.error("Please enter the PO Number.");
      return;
    }

    if (!commonPOCopy) {
      toast.error("Please upload the PO Copy.");
      return;
    }

    let allValid = true;
    selectedRecordIds.forEach((id) => {
      const data = bulkFormData[id];
      if (!data || !data.basicValue || !data.totalWithTax || !data.hsn || !data.gst) {
        allValid = false;
      }
    });

    if (!allValid) {
      toast.error("Please fill all required fields for selected records.");
      return;
    }

    // OTP orders ticked for this PO: each qty within that order's pending, and per PO line
    // never more than the line's own qty.
    const otpAllocations = Object.entries(otpPick).map(([k, qty]) => {
      const [recordId, indentCreationId] = k.split("|");
      const d = (otpDemand || []).find((x) => otpKey(recordId, x) === k);
      return { recordId, indentCreationId, itemName: d?.itemName, itemCode: d?.itemCode, qty: Number(qty), pending: d?.pending ?? 0 };
    });
    const badQty = otpAllocations.find((a) => !(a.qty > 0) || a.qty > a.pending);
    if (badQty) {
      toast.error(`OTP order qty for ${badQty.itemName} must be between 1 and ${badQty.pending}.`);
      return;
    }
    const overLine = selectedRecordIds.find((id) => otpSelectedFor(id) > (parseFloat(getSelectedRecord(id)?.data?.quantity) || 0));
    if (overLine) {
      toast.error(`OTP orders ticked for ${getSelectedRecord(overLine)?.data?.itemName} exceed this PO line's qty.`);
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    const recordsToProcess = selectedRecordIds
      .map((id) => {
        const record = getSelectedRecord(id);
        const data = bulkFormData[id];
        return { record, data };
      })
      .filter((item) => item.record);

    const processPromise = (async () => {
      try {
        let finalFileUrl = "";

        if (commonPOCopy instanceof File) {
          try {
            const fileData = new FormData();
            fileData.append("file", commonPOCopy);
            fileData.append("folder", "pos");

            const uploadRes = await fetch("/api/upload-supabase", {
              method: "POST",
              body: fileData,
            });

            if (!uploadRes.ok) throw new Error(`Upload failed with status ${uploadRes.status}`);
            const uploadJson = await uploadRes.json();

            if (uploadJson.success && uploadJson.url) {
              finalFileUrl = uploadJson.url;
            } else {
              throw new Error(uploadJson.error || "Upload failed");
            }
          } catch (err: any) {
            console.error("PO Copy upload error:", err);
            throw new Error(`PO Copy attachment upload failed: ${err.message}`);
          }
        }

        const recordsPayload = recordsToProcess.map(({ record, data }) => {
          const { perItemPkgTotal } = getPkgTotals(commonPkgAmount, commonPkgGST, recordsToProcess.length);
          const basicVal = parseFloat(data.basicValue) || 0;
          const existingTax = parseFloat(data.totalWithTax) - basicVal;
          const finalTotalWithTax = (basicVal + existingTax + perItemPkgTotal).toFixed(2);

          return {
            recordId: record.id,
            basicValue: data.basicValue,
            totalWithTax: finalTotalWithTax,
            hsn: data.hsn,
            itemName: record.data.itemName,
            gst: data.gst,
          };
        });

        const res = await fetch("/api/po-entry", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "insertPOEntry",
            poNumber: commonPONumber,
            poCopy: finalFileUrl,
            pkgAmount: commonPkgAmount || null,
            pkgGST: commonPkgGST || null,
            records: recordsPayload,
            otpAllocations: otpAllocations.map(({ pending: _p, ...a }) => a),
            by: user,
          }),
        });

        const result = await res.json();
        if (!result.success) throw new Error(result.error || "Failed to submit PO Entry");
        if (result.hsnError) {
          toast.error("PO saved, but HSN was NOT updated in Item Master", { description: result.hsnError, duration: 12000 });
        }
        if (result.otpError) {
          toast.error("PO saved, but OTP orders were NOT linked", { description: result.otpError, duration: 12000 });
        } else if (result.otpLinked) {
          toast.success(`${result.otpLinked} OTP order item${result.otpLinked > 1 ? "s" : ""} linked to PO ${commonPONumber}`);
        }

        invalidateSidebarCounts();
        refreshData();
        setOpen(false);
        setSelectedRecordIds([]);
        setSelectedRecordsMap(new Map());
        setBulkFormData({});
        return { successCount: recordsToProcess.length, total: recordsToProcess.length };
      } catch (err: any) {
        setSubmitError(err.message || "Error during bulk processing");
        throw err;
      } finally {
        setIsSubmitting(false);
      }
    })();

    toast.promise(processPromise, {
      loading: `Processing ${recordsToProcess.length} POs...`,
      success: (data) => `Successfully processed ${data.successCount} of ${data.total} POs.`,
      error: (err) => `Error during bulk processing: ${err.message}`,
    });
  };

  const toggleSelectAll = () => {
    const allSelected = pendingRows.length > 0 && pendingRows.every((r) => selectedRecordIds.includes(r.id));
    if (allSelected) {
      const drop = new Set(pendingRows.map((r) => r.id));
      setSelectedRecordIds((prev) => prev.filter((id) => !drop.has(id)));
      setSelectedRecordsMap((prev) => {
        const next = new Map(prev);
        drop.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      const addIds = pendingRows.map((r) => r.id);
      setSelectedRecordIds((prev) => Array.from(new Set([...prev, ...addIds])));
      setSelectedRecordsMap((prev) => {
        const next = new Map(prev);
        pendingRows.forEach((r) => next.set(r.id, r));
        return next;
      });
    }
  };

  const toggleSelectOne = (record: any) => {
    setSelectedRecordIds((prev) =>
      prev.includes(record.id) ? prev.filter((x) => x !== record.id) : [...prev, record.id]
    );
    setSelectedRecordsMap((prev) => {
      const next = new Map(prev);
      if (next.has(record.id)) next.delete(record.id);
      else next.set(record.id, record);
      return next;
    });
  };

  return (
    <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
      {submitError && (
        <div className="shrink-0 p-3 bg-red-50 border border-red-200 text-red-600 rounded-lg text-sm flex items-center justify-between gap-2">
          <span><span className="font-medium">Error:</span> {submitError}</span>
          <button type="button" onClick={() => setSubmitError(null)} className="text-red-500 hover:text-red-700" aria-label="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "pending" | "history")}
        className="w-full flex-1 flex flex-col min-h-0 gap-2"
      >
        <div className="shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <TabsList className="bg-muted p-1 rounded-xl h-auto grid grid-cols-2 gap-1.5 border border-border w-full sm:w-auto shadow-2xs">
              <TabsTrigger
                value="pending"
                className="text-sm sm:text-base py-1.5 px-2.5 sm:py-2 sm:px-4 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-md flex items-center gap-2 sm:gap-3 transition-all cursor-pointer text-foreground"
              >
                <ClipboardList className="w-5 h-5 opacity-80 shrink-0" />
                <span className="font-bold">Pending</span>
                <Badge
                  variant="secondary"
                  className={cn(
                    "px-2.5 py-0.5 font-extrabold rounded-full text-xs min-w-[24px] text-center border-none transition-all",
                    activeTab === "pending" ? "bg-white text-red-600 shadow-xs" : "bg-red-100 text-red-700"
                  )}
                >
                  {pendingCount}
                </Badge>
              </TabsTrigger>
              <TabsTrigger
                value="history"
                className="text-sm sm:text-base py-1.5 px-2.5 sm:py-2 sm:px-4 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-md flex items-center gap-2 sm:gap-3 transition-all cursor-pointer text-foreground"
              >
                <History className="w-5 h-5 opacity-80 shrink-0" />
                <span className="font-bold">History</span>
                <Badge
                  variant="secondary"
                  className={cn(
                    "px-2.5 py-0.5 font-bold rounded-full text-xs min-w-[24px] text-center border-none transition-all",
                    activeTab === "history" ? "bg-white text-emerald-600 shadow-xs" : "bg-green-100 text-green-800"
                  )}
                >
                  {historyCount}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search Indent, Item, Vendor, PO..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-9 pl-9 bg-card border-input focus:ring-ring focus:border-ring"
              />
            </div>

            <button
              type="button"
              onClick={() => setFilterDialogOpen(true)}
              className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent"
            >
              <SlidersHorizontal className="h-4 w-4" />
              Filters
              {activeFilterCount > 0 && (
                <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">{activeFilterCount}</span>
              )}
            </button>

            <ColumnSelector
              options={activeTab === "pending" ? PENDING_COLUMNS : HISTORY_COLUMNS}
              visible={columnPanel.visible}
              onToggle={columnPanel.toggle}
              onSelectAll={columnPanel.showAll}
              onHideAll={() => columnPanel.hideAll()}
            />

            {selectedRecordIds.length > 0 && activeTab === "pending" && (
              <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto">
                <Button
                  onClick={handleOpenBulkForm}
                  className="h-9 px-3 bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-medium"
                >
                  Create PO ({selectedRecordIds.length})
                </Button>
              </div>
            )}
          </div>
        </div>

        {filterDialogOpen && (
          <div
            className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4"
            onClick={() => setFilterDialogOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Filters"
              className="flex max-h-[90vh] w-full max-w-md flex-col rounded-xl bg-card border border-border shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
                <h2 className="text-lg font-semibold text-foreground">Filters</h2>
                <button
                  type="button"
                  onClick={() => setFilterDialogOpen(false)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-accent"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
                <div className="space-y-1.5">
                  <label className="text-sm font-semibold text-foreground">Indent Wise Filter</label>
                  <Select value={indentFilter} onValueChange={(val) => setIndentFilter(val as any)}>
                    <SelectTrigger className="w-full border-input bg-card">
                      <SelectValue placeholder="No Filter" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="no_filter">No Filter</SelectItem>
                      <SelectItem value="increasing">Increasing</SelectItem>
                      <SelectItem value="decreasing">Decreasing</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-semibold text-foreground">Location</label>
                  <Select value={locationFilter} onValueChange={(val) => setLocationFilter(val)}>
                    <SelectTrigger className="w-full border-input bg-card">
                      <SelectValue placeholder="All Locations" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="All">All Locations</SelectItem>
                      {warehouseOptions.map((loc) => (
                        <SelectItem key={loc} value={loc}>{loc}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-border px-5 py-3">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setIndentFilter("no_filter");
                    setLocationFilter("All");
                  }}
                >
                  Reset
                </Button>
                <Button type="button" size="sm" onClick={() => setFilterDialogOpen(false)}>
                  Done
                </Button>
              </div>
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0">
          <TabsContent value="pending" className="mt-0 outline-none h-full">
            <PoEntryPending
              pending={pendingRows}
              selectedRecordIds={selectedRecordIds}
              toggleSelectAll={toggleSelectAll}
              toggleSelectOne={toggleSelectOne}
              visibleColumns={visiblePendingColumnsList}
              getVendorData={getVendorData}
              paymentTermsList={PAYMENT_TERMS_LIST}
              fillHeight
              page={pendingPage}
              pageSize={pendingPageSize}
              totalCount={pendingCount}
              onPageChange={setPendingPage}
              onPageSizeChange={(s) => {
                setPendingPageSize(s);
                setPendingPage(1);
              }}
              loading={isLoading && activeTab === "pending"}
            />
          </TabsContent>

          <TabsContent value="history" className="mt-0 outline-none h-full">
            <PoEntryHistory
              completed={historyRows}
              visibleColumns={visibleHistoryColumnsList}
              getVendorData={getVendorData}
              paymentTermsList={PAYMENT_TERMS_LIST}
              isAdmin={isAdmin}
              onEdit={handleOpenEditHistory}
              fillHeight
              page={historyPage}
              pageSize={historyPageSize}
              totalCount={historyCount}
              onPageChange={setHistoryPage}
              onPageSizeChange={(s) => {
                setHistoryPageSize(s);
                setHistoryPage(1);
              }}
              loading={isLoading && activeTab === "history"}
            />
          </TabsContent>
        </div>
      </Tabs>

      {/* BULK PO MODAL */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[95vw] sm:max-w-5xl max-h-[92vh] flex flex-col p-0 overflow-hidden border border-border shadow-2xl rounded-xl bg-card">
          <div className="bg-slate-900 px-4 sm:px-6 py-4 flex flex-col gap-1 shrink-0">
            <DialogTitle className="text-white text-base sm:text-lg font-bold">
              Bulk PO Creation ({selectedRecordIds.length} item{selectedRecordIds.length > 1 ? "s" : ""})
            </DialogTitle>
            <p className="text-slate-300 text-xs">Fill PO details for all selected items</p>
          </div>

          <form onSubmit={handleBulkSubmit} className="flex-1 overflow-y-auto space-y-5 p-4 sm:p-6">
            {selectedRecordIds.length > 1 && (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 max-w-sm bg-muted/50 p-3 rounded-xl border border-border">
                <Label htmlFor="grand-total-display" className="text-xs font-bold uppercase tracking-wider text-foreground whitespace-nowrap">
                  Grand Total (w/ Tax):
                </Label>
                <div className="relative flex-1">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-foreground font-bold">₹</span>
                  <Input
                    id="grand-total-display"
                    type="text"
                    readOnly
                    value={(
                      selectedRecordIds.reduce((sum, recordId) => {
                        const data = bulkFormData[recordId] || {};
                        return sum + (parseFloat(data.totalWithTax) || 0);
                      }, 0) + getPkgTotals(commonPkgAmount, commonPkgGST, selectedRecordIds.length).totalPkg
                    ).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    className="pl-7 bg-card border-input cursor-not-allowed font-extrabold text-emerald-700 h-9"
                  />
                </div>
              </div>
            )}

            {/* SHARED PO NUMBER */}
            <div className="border border-border rounded-xl p-4 bg-muted/20">
              <div className="space-y-2">
                <Label htmlFor="common-poNumber" className="text-sm font-bold text-foreground uppercase tracking-wider">
                  PO Number <span className="text-red-500">*</span>
                  <span className="text-xs font-normal text-muted-foreground ml-2">(applies to all items)</span>
                </Label>
                <Input
                  id="common-poNumber"
                  value={commonPONumber}
                  onChange={(e) => setCommonPONumber(e.target.value)}
                  required
                  placeholder="PO-2025-001"
                  className="bg-card border-input"
                />
                {poDupMatches.length > 0 && (
                  <p role="alert" className="text-sm font-semibold text-red-600">
                    {poDupMatches.join(", ")} already exists, please verify before submitting.
                  </p>
                )}
              </div>
            </div>

            {/* SHARED PACKAGING/FORWARDING */}
            <div className="border border-border rounded-xl p-4 bg-amber-50/30">
              <div className="space-y-3">
                <Label className="text-sm font-bold text-foreground uppercase tracking-wider">
                  Packaging / Forwarding
                  <span className="text-xs font-normal text-muted-foreground ml-2">(applies to all items, divided equally)</span>
                </Label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="common-pkgAmount" className="text-xs font-semibold text-foreground">Amount</Label>
                    <Input
                      id="common-pkgAmount"
                      type="number"
                      step="0.01"
                      value={commonPkgAmount}
                      onChange={(e) => setCommonPkgAmount(e.target.value)}
                      placeholder="0.00"
                      className="bg-card border-input"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="common-pkgGST" className="text-xs font-semibold text-foreground">GST on Packaging</Label>
                    <Select value={commonPkgGST} onValueChange={setCommonPkgGST}>
                      <SelectTrigger id="common-pkgGST" className="bg-card border-input">
                        <SelectValue placeholder="Select GST" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0%">0%</SelectItem>
                        <SelectItem value="5%">5%</SelectItem>
                        <SelectItem value="12%">12%</SelectItem>
                        <SelectItem value="18%">18%</SelectItem>
                        <SelectItem value="28%">28%</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs font-semibold text-foreground">Total Packaging / Forwarding</Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={getPkgTotals(commonPkgAmount, commonPkgGST, selectedRecordIds.length).totalPkg.toFixed(2)}
                      readOnly
                      className="bg-muted/50 border-border text-foreground font-bold cursor-not-allowed"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* PER-ITEM SECTIONS */}
            {selectedRecordIds.map((recordId) => {
              const record = getSelectedRecord(recordId);
              if (!record) return null;
              const v = getVendorData(record);
              const data = bulkFormData[recordId] || {};

              return (
                <div key={recordId} className="border border-border rounded-xl p-4 bg-card">
                  <div className="mb-4 pb-3 border-b border-border">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
                      <div><strong className="text-foreground">Indent-No:</strong> <span className="font-bold text-foreground">{record.data.indentNumber}</span></div>
                      <div><strong className="text-foreground">Item:</strong> <span className="font-bold text-foreground">{record.data.itemName}</span></div>
                      <div><strong className="text-foreground">Qty:</strong> <span className="font-bold text-foreground">{record.data.quantity}</span></div>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      Vendor: <span className="font-bold text-foreground">{v.name}</span> | Rate: <span className="font-bold text-foreground">₹{v.rate}</span>
                    </div>
                  </div>

                  {/* OTP orders waiting for this item */}
                  {(() => {
                    const rows = (otpDemand || []).filter((d) => otpMatches(record, d));
                    const selected = otpSelectedFor(recordId);
                    const lineQty = parseFloat(record.data.quantity) || 0;
                    if (otpDemand === null) {
                      return (
                        <p className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading OTP orders waiting for this item…
                        </p>
                      );
                    }
                    if (otpDemandError) return <p className="mb-4 text-xs text-red-600">OTP orders could not be loaded: {otpDemandError}</p>;
                    if (rows.length === 0) return null;
                    return (
                      <div className="mb-4 rounded-lg border border-border overflow-x-auto">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
                          <p className="text-xs font-semibold text-foreground">OTP orders waiting for this item — tick the ones this PO covers</p>
                          <p className={cn("text-xs font-bold", selected > lineQty ? "text-red-600" : "text-muted-foreground")}>
                            Selected {selected} of PO qty {lineQty}
                          </p>
                        </div>
                        <div className="divide-y divide-border">
                          {rows.map((d) => {
                            const k = otpKey(recordId, d);
                            const checked = k in otpPick;
                            return (
                              <label key={k} className="grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-3 px-3 py-2 text-xs">
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={(on) =>
                                    setOtpPick((prev) => {
                                      const next = { ...prev };
                                      if (on) next[k] = String(d.pending);
                                      else delete next[k];
                                      return next;
                                    })
                                  }
                                />
                                <div className="min-w-0">
                                  <p className="font-semibold text-foreground">{d.orderNo} <span className="font-normal text-muted-foreground">CRM: {d.crmName || "-"}</span></p>
                                  <p className="truncate text-muted-foreground">{d.companyName}</p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="text-muted-foreground whitespace-nowrap">Pending {d.pending}</span>
                                  <Input
                                    type="number"
                                    min={1}
                                    max={d.pending}
                                    disabled={!checked}
                                    value={otpPick[k] ?? ""}
                                    onChange={(e) => setOtpPick((prev) => ({ ...prev, [k]: e.target.value }))}
                                    className="h-7 w-20 text-right"
                                    aria-label={`Qty for ${d.orderNo}`}
                                  />
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor={`${recordId}-basicValue`} className="text-xs font-semibold text-foreground">
                        Basic Value <span className="text-red-500">*</span>
                      </Label>
                      <Input
                        id={`${recordId}-basicValue`}
                        type="number"
                        step="0.01"
                        value={data.basicValue || ""}
                        readOnly
                        className="bg-muted/40 border-border text-foreground font-semibold cursor-not-allowed"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor={`${recordId}-gst`} className="text-xs font-semibold text-foreground">
                        GST <span className="text-red-500">*</span>
                      </Label>
                      <Select
                        value={data.gst || ""}
                        onValueChange={(val) => {
                          const basic = parseFloat(data.basicValue) || 0;
                          let taxRate = 0;
                          if (val === "5%") taxRate = 0.05;
                          if (val === "12%") taxRate = 0.12;
                          if (val === "18%") taxRate = 0.18;
                          if (val === "28%") taxRate = 0.28;
                          const total = (basic + basic * taxRate).toFixed(2);
                          setBulkFormData((prev) => ({
                            ...prev,
                            [recordId]: { ...prev[recordId], gst: val, totalWithTax: total },
                          }));
                        }}
                      >
                        <SelectTrigger id={`${recordId}-gst`} className="border-input bg-card">
                          <SelectValue placeholder="Select GST" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="5%">5%</SelectItem>
                          <SelectItem value="12%">12%</SelectItem>
                          <SelectItem value="18%">18%</SelectItem>
                          <SelectItem value="28%">28%</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2">
                      <Label className="text-xs font-semibold text-foreground">Pkg/Fwd Share</Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={getPkgTotals(commonPkgAmount, commonPkgGST, selectedRecordIds.length).perItemPkgTotal.toFixed(2)}
                        readOnly
                        className="bg-muted/40 border-border text-foreground font-bold cursor-not-allowed"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor={`${recordId}-totalWithTax`} className="text-xs font-semibold text-foreground">
                        Total With Tax <span className="text-red-500">*</span>
                      </Label>
                      <Input
                        id={`${recordId}-totalWithTax`}
                        type="number"
                        step="0.01"
                        value={(
                          (parseFloat(data.totalWithTax) || 0) +
                          getPkgTotals(commonPkgAmount, commonPkgGST, selectedRecordIds.length).perItemPkgTotal
                        ).toFixed(2)}
                        readOnly
                        className="bg-muted/50 border-border text-foreground font-bold cursor-not-allowed"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor={`${recordId}-hsn`} className="text-xs font-semibold text-foreground">
                        HSN <span className="text-red-500">*</span>
                      </Label>
                      <Input
                        id={`${recordId}-hsn`}
                        value={data.hsn || ""}
                        onChange={(e) =>
                          setBulkFormData((prev) => ({
                            ...prev,
                            [recordId]: { ...prev[recordId], hsn: e.target.value },
                          }))
                        }
                        required
                        placeholder="HSN Code"
                        className="border-input bg-card"
                      />
                    </div>
                  </div>
                </div>
              );
            })}

            {/* SHARED PO COPY */}
            <div className="border border-border rounded-xl p-4 bg-muted/20">
              <div className="space-y-2">
                <Label className="text-sm font-bold text-foreground uppercase tracking-wider">
                  PO Copy <span className="text-red-500">*</span>
                  <span className="text-xs font-normal text-muted-foreground ml-2">(applies to all items)</span>
                </Label>
                <div>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                    onChange={(e) => setCommonPOCopy(e.target.files?.[0] || null)}
                    className="hidden"
                    id="common-file"
                  />
                  <label
                    htmlFor="common-file"
                    className="flex items-center justify-center w-full p-4 border-2 border-dashed border-input bg-card hover:border-sidebar-primary hover:bg-accent/20 transition-all rounded-xl cursor-pointer text-foreground font-bold text-sm"
                  >
                    <Upload className="w-4 h-4 mr-2 text-sidebar-primary" />
                    Upload PO copy
                  </label>
                  {commonPOCopy && (
                    <div className="mt-2 p-2 bg-card border border-border rounded-xl flex items-center justify-between text-sm text-foreground font-medium">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="w-4 h-4 text-sidebar-primary shrink-0" />
                        <span className="truncate">{commonPOCopy.name}</span>
                        <span className="text-muted-foreground shrink-0">
                          ({(commonPOCopy.size / 1024).toFixed(1)} KB)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCommonPOCopy(null)}
                        className="text-muted-foreground hover:text-red-600 transition-colors"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </form>

          <DialogFooter className="shrink-0 border-t border-border p-4 gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleBulkSubmit}
              className="bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-bold px-6"
              disabled={
                isSubmitting ||
                selectedRecordIds.length === 0 ||
                !commonPONumber.trim() ||
                !commonPOCopy ||
                !selectedRecordIds.every((id) => {
                  const d = bulkFormData[id];
                  return d?.basicValue && d?.totalWithTax && d?.hsn && d?.gst;
                })
              }
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Creating POs...
                </>
              ) : (
                `Create ${selectedRecordIds.length} PO${selectedRecordIds.length > 1 ? "s" : ""}`
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Admin: Edit History PO group modal */}
      <Dialog open={openEditModal} onOpenChange={setOpenEditModal}>
        <DialogContent className="w-[95vw] sm:max-w-4xl max-h-[92vh] flex flex-col p-0 overflow-hidden border border-border shadow-2xl rounded-xl bg-card">
          <div className="bg-slate-900 px-4 sm:px-6 py-4 flex flex-col gap-1 shrink-0">
            <DialogTitle className="text-white text-base sm:text-lg font-bold">
              Edit PO {editGroupPoNumber} ({editGroupItems.length} item{editGroupItems.length === 1 ? "" : "s"})
            </DialogTitle>
            <p className="text-slate-300 text-xs">Every indent under this PO Number — Basic Value edits also update Update-3-Vendors&apos; rate</p>
          </div>

          {isLoadingEditGroup ? (
            <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
              <Loader2 className="w-8 h-8 animate-spin mb-3 text-sidebar-primary" />
              <p className="font-medium">Loading PO group...</p>
            </div>
          ) : (
            <>
              <div className="flex-1 overflow-y-auto space-y-5 p-4 sm:p-6">
                <div className="border border-border rounded-xl p-4 bg-amber-50/30">
                  <div className="space-y-3">
                    <Label className="text-sm font-bold text-foreground uppercase tracking-wider">
                      Packaging / Forwarding
                      <span className="text-xs font-normal text-muted-foreground ml-2">(applies to all items, divided equally)</span>
                    </Label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="space-y-2">
                        <Label className="text-xs font-semibold text-foreground">Amount</Label>
                        <Input
                          type="number"
                          step="0.01"
                          value={editGroupPkgAmount}
                          onChange={(e) => setEditGroupPkgAmount(e.target.value)}
                          placeholder="0.00"
                          className="bg-card border-input"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label className="text-xs font-semibold text-foreground">GST on Packaging</Label>
                        <Select value={editGroupPkgGST} onValueChange={setEditGroupPkgGST}>
                          <SelectTrigger className="bg-card border-input">
                            <SelectValue placeholder="Select GST" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="0%">0%</SelectItem>
                            <SelectItem value="5%">5%</SelectItem>
                            <SelectItem value="12%">12%</SelectItem>
                            <SelectItem value="18%">18%</SelectItem>
                            <SelectItem value="28%">28%</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label className="text-xs font-semibold text-foreground">Total Packaging / Forwarding</Label>
                        <Input
                          type="number"
                          step="0.01"
                          value={getPkgTotals(editGroupPkgAmount, editGroupPkgGST, editGroupItems.length || 1).totalPkg.toFixed(2)}
                          readOnly
                          className="bg-muted/50 border-border text-foreground font-bold cursor-not-allowed"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {editGroupItems.map((item) => (
                  <div key={item.indentNo} className="border border-border rounded-xl p-4 bg-card">
                    <div className="mb-4 pb-3 border-b border-border">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
                        <div><strong className="text-foreground">Indent-No:</strong> <span className="font-bold text-foreground">{item.indentNo}</span></div>
                        <div><strong className="text-foreground">Item:</strong> <span className="font-bold text-foreground">{item.itemName}</span></div>
                        <div><strong className="text-foreground">Qty:</strong> <span className="font-bold text-foreground">{item.quantity}</span></div>
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        Vendor: <span className="font-bold text-foreground">{item.vendorName}</span>
                        {" | "}Current Rate: <span className="font-bold text-foreground">₹{item.vendorRate ?? "-"}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                      <div className="space-y-2">
                        <Label className="text-xs font-semibold text-foreground">
                          Basic Value <span className="text-red-500">*</span>
                        </Label>
                        <Input
                          type="number"
                          step="0.01"
                          value={item.basicValue}
                          onChange={(e) => updateEditGroupItem(item.indentNo, "basicValue", e.target.value)}
                          className="border-input bg-card"
                        />
                        <p className="text-[10px] text-muted-foreground">
                          New rate: ₹{item.quantity > 0 ? ((parseFloat(item.basicValue) || 0) / item.quantity).toFixed(2) : "-"}
                        </p>
                      </div>

                      <div className="space-y-2">
                        <Label className="text-xs font-semibold text-foreground">
                          GST <span className="text-red-500">*</span>
                        </Label>
                        <Select
                          value={item.gst}
                          onValueChange={(val) => updateEditGroupItem(item.indentNo, "gst", val)}
                        >
                          <SelectTrigger className="border-input bg-card">
                            <SelectValue placeholder="Select GST" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="5%">5%</SelectItem>
                            <SelectItem value="12%">12%</SelectItem>
                            <SelectItem value="18%">18%</SelectItem>
                            <SelectItem value="28%">28%</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-2">
                        <Label className="text-xs font-semibold text-foreground">Pkg/Fwd Share</Label>
                        <Input
                          type="number"
                          step="0.01"
                          value={getPkgTotals(editGroupPkgAmount, editGroupPkgGST, editGroupItems.length || 1).perItemPkgTotal.toFixed(2)}
                          readOnly
                          className="bg-muted/40 border-border text-foreground font-bold cursor-not-allowed"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label className="text-xs font-semibold text-foreground">Total With Tax</Label>
                        <Input
                          type="number"
                          step="0.01"
                          value={previewTotalWithTax(item.basicValue, item.gst).toFixed(2)}
                          readOnly
                          className="bg-muted/50 border-border text-foreground font-bold cursor-not-allowed"
                        />
                      </div>
                    </div>
                  </div>
                ))}

                <div className="border border-border rounded-xl p-4 bg-muted/20">
                  <div className="space-y-2">
                    <Label className="text-sm font-bold text-foreground uppercase tracking-wider">
                      PO Copy
                      <span className="text-xs font-normal text-muted-foreground ml-2">(applies to all items)</span>
                    </Label>
                    <Input
                      type="file"
                      accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                      onChange={(e) => setEditGroupPoCopy(e.target.files?.[0] || editGroupPoCopy)}
                      className="h-9 text-sm bg-card"
                    />
                    {typeof editGroupPoCopy === "string" && editGroupPoCopy && (
                      <a href={editGroupPoCopy} target="_blank" rel="noopener noreferrer" className="text-xs text-sidebar-primary hover:underline">
                        View current PO Copy
                      </a>
                    )}
                  </div>
                </div>
              </div>

              <DialogFooter className="shrink-0 border-t border-border p-4 gap-2">
                <Button type="button" variant="outline" onClick={() => setOpenEditModal(false)} disabled={isSavingEdit}>
                  Cancel
                </Button>
                <Button
                  onClick={handleSaveEditGroupHistory}
                  disabled={isSavingEdit || editGroupItems.some((it) => !it.basicValue || !it.gst)}
                  className="bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-bold"
                >
                  {isSavingEdit ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
                  Save Changes
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <BackgroundSyncBanner visible={isSavingEdit} />
    </div>
  );
}
