"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useWorkflow } from "@/lib/workflow-context";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Building2,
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
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
import BackgroundSyncBanner from "@/components/background-sync-banner";
import Update3VendorsPending from "./update-3-vendors-pending";
import Update3VendorsHistory from "./update-3-vendors-history";

const PENDING_COLUMNS = [
  { key: "indentNumber", label: "Indent" },
  { key: "planned2", label: "Planned" },
  { key: "createdBy", label: "Created By" },
  { key: "category", label: "Category" },
  { key: "itemName", label: "Item" },
  { key: "quantity", label: "Qty" },
  { key: "approvedQty", label: "Approved Qty" },
  { key: "warehouseLocation", label: "Warehouse" },
  { key: "itemCode", label: "Item Code" },
  { key: "leadTime", label: "Lead Time" },
  { key: "status", label: "Status" },
  { key: "vendorType", label: "Vendor Type" },
  { key: "remarks", label: "Remarks" },
  { key: "img", label: "Attachment" },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNumber", label: "Indent" },
  { key: "planned2", label: "Planned" },
  { key: "actual2", label: "Actual" },
  { key: "delay2", label: "Delay" },
  { key: "createdBy", label: "Created By" },
  { key: "category", label: "Category" },
  { key: "itemName", label: "Item" },
  { key: "quantity", label: "Qty" },
  { key: "warehouseLocation", label: "Warehouse" },
  { key: "itemCode", label: "Item Code" },
  { key: "leadTime", label: "Lead Time" },
  { key: "status", label: "Status" },
  { key: "approvedQty", label: "Approved Qty" },
  { key: "vendorType", label: "Vendor Type" },
  { key: "remarks", label: "Remarks" },
  { key: "img", label: "Attachment" },
] as const;

// Module-scope cache + in-flight dedupe for vendor list + payment terms (no lto_items).
type Update3VendorOptions = { vendorListOptions: string[]; paymentTermsOptions: string[] };
let cachedVendorOptions: Update3VendorOptions | null = null;
let vendorOptionsInFlight: Promise<Update3VendorOptions> | null = null;

async function loadUpdate3VendorOptions(): Promise<Update3VendorOptions> {
  if (cachedVendorOptions) return cachedVendorOptions;
  if (!vendorOptionsInFlight) {
    vendorOptionsInFlight = fetch("/api/dropdowns?section=update-3-vendors-options")
      .then((res) => res.json())
      .then((json) => {
        if (!json?.success || !json.data) {
          vendorOptionsInFlight = null;
          return { vendorListOptions: [], paymentTermsOptions: [] };
        }
        const data: Update3VendorOptions = {
          vendorListOptions: json.data.vendorListOptions || [],
          paymentTermsOptions: json.data.paymentTermsOptions || [],
        };
        cachedVendorOptions = data;
        return data;
      })
      .catch((e) => {
        console.error("Failed to fetch vendor options:", e);
        vendorOptionsInFlight = null;
        return { vendorListOptions: [], paymentTermsOptions: [] };
      });
  }
  return vendorOptionsInFlight;
}

const fuzzyFilter = (list: string[], search: string): string[] => {
  if (!search.trim()) return list.slice(0, 50);
  const normalizedSearch = search.toLowerCase().replace(/\s+/g, "");
  return list
    .filter((item) => item.toLowerCase().replace(/\s+/g, "").includes(normalizedSearch))
    .slice(0, 50);
};

export default function Stage3() {
  const { moveToNextStage, updateRecord } = useWorkflow();
  const { role, records: recordsAccess } = useAuth();
  const isAdmin = role?.toUpperCase() === "ADMIN";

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

  // Admin-only History edit modal
  const [openEditModal, setOpenEditModal] = useState(false);
  const [editingRecord, setEditingRecord] = useState<any>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editFormData, setEditFormData] = useState({
    vendor1Name: "", vendor1Rate: "", vendor1Terms: "",
    vendor2Name: "", vendor2Rate: "", vendor2Terms: "",
    vendor3Name: "", vendor3Rate: "", vendor3Terms: "",
  });

  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [currentRecord, setCurrentRecord] = useState<any>(null);

  // selectedRecordsMap holds full row objects so multi-select survives page changes.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedRecordsMap, setSelectedRecordsMap] = useState<Map<string, any>>(new Map());
  const [editedQuantities, setEditedQuantities] = useState<Record<string, string>>({});

  // Lazy-loaded vendor list + payment terms (only when modal opens).
  const [vendorList, setVendorList] = useState<string[]>([]);
  const [paymentTermsList, setPaymentTermsList] = useState<string[]>([]);

  useEffect(() => {
    if (!open && !openEditModal) return;
    let cancelled = false;
    loadUpdate3VendorOptions().then((opts) => {
      if (cancelled) return;
      setVendorList(opts.vendorListOptions);
      setPaymentTermsList(opts.paymentTermsOptions);
    });
    return () => {
      cancelled = true;
    };
  }, [open, openEditModal]);

  const [vendorSearch1, setVendorSearch1] = useState("");
  const [vendorSearch2, setVendorSearch2] = useState("");
  const [vendorSearch3, setVendorSearch3] = useState("");
  const [showVendorDropdown1, setShowVendorDropdown1] = useState(false);
  const [showVendorDropdown2, setShowVendorDropdown2] = useState(false);
  const [showVendorDropdown3, setShowVendorDropdown3] = useState(false);

  const [formData, setFormData] = useState({
    vendor1Name: "", vendor1Rate: "", vendor1Terms: "", vendor1DeliveryDate: "", vendor1Attachment: null as File | null,
    vendor2Name: "", vendor2Rate: "", vendor2Terms: "", vendor2DeliveryDate: "", vendor2Attachment: null as File | null,
    vendor3Name: "", vendor3Rate: "", vendor3Terms: "", vendor3DeliveryDate: "", vendor3Attachment: null as File | null,
  });

  const [bulkVendorData, setBulkVendorData] = useState<
    Record<number, Record<string, { rate: string; terms: string; deliveryDate: string }>>
  >({ 1: {}, 2: {}, 3: {} });

  const handleBulkVendorChange = (vendorNum: number, recordId: string, field: "rate" | "terms" | "deliveryDate", value: string) => {
    setBulkVendorData((prev) => ({
      ...prev,
      [vendorNum]: {
        ...prev[vendorNum],
        [recordId]: {
          ...(prev[vendorNum]?.[recordId] || { rate: "", terms: "", deliveryDate: "" }),
          [field]: value,
        },
      },
    }));
  };

  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearch = useDebounce(searchTerm, 400);
  const [indentFilter, setIndentFilter] = useState<"no_filter" | "increasing" | "decreasing">("no_filter");
  const warehouseOptions = useWarehouseOptions();
  const [locationFilter, setLocationFilter] = useState("All");
  const [filterDialogOpen, setFilterDialogOpen] = useState(false);
  const activeFilterCount = (indentFilter !== "no_filter" ? 1 : 0) + (locationFilter !== "All" ? 1 : 0);

  // Column visibility persisted per tab.
  const pendingColumnPanel = useColumnVisibility("pfms_update_3_vendors_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_update_3_vendors_cols_history", HISTORY_COLUMNS);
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
      search: debouncedSearch,
      location: locationFilter,
      indentFilter,
      role: role || "",
      records: recordsAccess || "",
    });
    fetch(`/api/update-3-vendors?${qs}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
        return res.json();
      })
      .then((json) => {
        if (!json.success) {
          toast.error(json.error || "Failed to load data");
          return;
        }
        if (activeTab === "pending") setPendingRows(json.data || []);
        else setHistoryRows(json.data || []);
        setPendingCount(json.pendingCount || 0);
        setHistoryCount(json.historyCount || 0);
      })
      .catch((e: any) => {
        if (e.name !== "AbortError") {
          console.error("Stage 3 Fetch error details:", e.message || e);
          toast.error("Failed to load data");
        }
      })
      .finally(() => setIsLoading(false));
    return () => controller.abort();
  }, [activeTab, pendingPage, historyPage, pendingPageSize, historyPageSize, debouncedSearch, locationFilter, indentFilter, role, recordsAccess, refreshNonce]);

  const fetchData = async () => {
    setRefreshNonce((n) => n + 1);
  };

  // ---- Admin: edit a completed History record ----
  const handleOpenEditHistory = useCallback((record: any) => {
    setEditingRecord(record);
    setEditFormData({
      vendor1Name: record.data.vendor1Name || "",
      vendor1Rate: record.data.vendor1Rate ?? "",
      vendor1Terms: record.data.vendor1Terms || "",
      vendor2Name: record.data.vendor2Name || "",
      vendor2Rate: record.data.vendor2Rate ?? "",
      vendor2Terms: record.data.vendor2Terms || "",
      vendor3Name: record.data.vendor3Name || "",
      vendor3Rate: record.data.vendor3Rate ?? "",
      vendor3Terms: record.data.vendor3Terms || "",
    });
    setOpenEditModal(true);
  }, []);

  const handleSaveEditHistory = useCallback(async () => {
    if (!editingRecord) return;
    setIsSavingEdit(true);
    try {
      const res = await fetch("/api/update-3-vendors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "editHistory",
          indentNo: editingRecord.data.indentNumber,
          ...editFormData,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to save changes");

      toast.success("Record updated — related PO Entry values (if any) have been synced.");
      setOpenEditModal(false);
      setEditingRecord(null);
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || "Failed to save changes");
    } finally {
      setIsSavingEdit(false);
    }
  }, [editingRecord, editFormData]);

  const numVendors = 3;

  const getVendorSearchState = useCallback((num: number) => {
    if (num === 1) return { search: vendorSearch1, setSearch: setVendorSearch1, show: showVendorDropdown1, setShow: setShowVendorDropdown1 };
    if (num === 2) return { search: vendorSearch2, setSearch: setVendorSearch2, show: showVendorDropdown2, setShow: setShowVendorDropdown2 };
    return { search: vendorSearch3, setSearch: setVendorSearch3, show: showVendorDropdown3, setShow: setShowVendorDropdown3 };
  }, [vendorSearch1, vendorSearch2, vendorSearch3, showVendorDropdown1, showVendorDropdown2, showVendorDropdown3]);

  const resetForm = useCallback(() => {
    setOpen(false);
    setCurrentRecord(null);
    setSubmitError(null);
    setFormData({
      vendor1Name: "", vendor1Rate: "", vendor1Terms: "", vendor1DeliveryDate: "", vendor1Attachment: null,
      vendor2Name: "", vendor2Rate: "", vendor2Terms: "", vendor2DeliveryDate: "", vendor2Attachment: null,
      vendor3Name: "", vendor3Rate: "", vendor3Terms: "", vendor3DeliveryDate: "", vendor3Attachment: null,
    });
    setBulkVendorData({ 1: {}, 2: {}, 3: {} });
  }, []);

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.size === 0 || !currentRecord) return;

    const submissionData = { ...formData };
    const idsToProcess = Array.from(selectedIds);
    resetForm();

    const submitPromise = (async () => {
      const vendorImageUrls: string[] = ["", "", ""];

      for (let i = 1; i <= numVendors; i++) {
        const attachment = submissionData[`vendor${i}Attachment` as keyof typeof submissionData];

        if (attachment instanceof File) {
          try {
            const fileData = new FormData();
            fileData.append("file", attachment);
            fileData.append("folder", "vendors");

            const uploadRes = await fetch("/api/upload-supabase", {
              method: "POST",
              body: fileData,
            });
            if (!uploadRes.ok) throw new Error(`Upload failed with status ${uploadRes.status}`);
            const uploadJson = await uploadRes.json();
            if (uploadJson.success && uploadJson.url) vendorImageUrls[i - 1] = uploadJson.url;
            else throw new Error(uploadJson.error || "Upload failed");
          } catch (err: any) {
            console.error(`Vendor ${i} upload error:`, err);
            throw new Error(`Vendor ${i} attachment error: ${err.message}`);
          }
        } else if (typeof attachment === "string") {
          vendorImageUrls[i - 1] = attachment;
        }
      }

      const res = await fetch("/api/update-3-vendors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "insertVendors",
          idsToProcess,
          submissionData,
          bulkVendorData,
          vendorImageUrls,
        }),
      });

      const result = await res.json();
      if (!result.success) throw new Error(result.error || "Failed to update vendors");

      idsToProcess.forEach((id) => {
        updateRecord(id, { ...submissionData });
        moveToNextStage(id);
      });

      invalidateSidebarCounts();
      await fetchData();
      setSelectedIds(new Set());
      setSelectedRecordsMap(new Map());

      return { success: true };
    })();

    toast.promise(submitPromise, {
      loading: `Saving Vendor details for ${idsToProcess.length} record(s)...`,
      success: "Vendor details saved successfully!",
      error: (err) => `Failed to save: ${err.message}`,
    });
  }, [selectedIds, currentRecord, formData, bulkVendorData, moveToNextStage, updateRecord, resetForm]);

  const toggleSelection = useCallback((record: any) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(record.id)) next.delete(record.id);
      else next.add(record.id);
      return next;
    });
    setSelectedRecordsMap((prev) => {
      const next = new Map(prev);
      if (next.has(record.id)) next.delete(record.id);
      else next.set(record.id, record);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    const allSelected = pendingRows.length > 0 && pendingRows.every((r) => selectedIds.has(r.id));
    if (allSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        pendingRows.forEach((r) => next.delete(r.id));
        return next;
      });
      setSelectedRecordsMap((prev) => {
        const next = new Map(prev);
        pendingRows.forEach((r) => next.delete(r.id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        pendingRows.forEach((r) => next.add(r.id));
        return next;
      });
      setSelectedRecordsMap((prev) => {
        const next = new Map(prev);
        pendingRows.forEach((r) => next.set(r.id, r));
        return next;
      });
    }
  }, [pendingRows, selectedIds]);

  const selectedRecordsList = useMemo(
    () => Array.from(selectedIds).map((id) => selectedRecordsMap.get(id)).filter(Boolean),
    [selectedIds, selectedRecordsMap]
  );

  const handleBulkUpdate = useCallback(() => {
    if (selectedRecordsList.length === 0) return;
    setCurrentRecord(selectedRecordsList[0]);
    setOpen(true);
  }, [selectedRecordsList]);

  const vendorCount = useMemo(() => {
    let filled = 0;
    for (let i = 1; i <= numVendors; i++) {
      if (formData[`vendor${i}Name` as keyof typeof formData]) filled++;
    }
    return filled;
  }, [formData, numVendors]);

  const handleFileRemove = useCallback((n: number) => {
    setFormData((prev) => ({ ...prev, [`vendor${n}Attachment`]: null }));
  }, []);

  return (
    <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as any)}
        className="w-full flex-1 flex flex-col min-h-0 gap-2"
      >
        <div className="shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <TabsList className="bg-muted p-1 rounded-xl h-auto grid grid-cols-2 gap-1.5 border border-border w-full sm:w-auto shadow-2xs">
              <TabsTrigger
                value="pending"
                className="text-sm sm:text-base py-1.5 px-2.5 sm:py-2 sm:px-4 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-md flex items-center gap-2 sm:gap-3 transition-all cursor-pointer text-slate-700"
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
                className="text-sm sm:text-base py-1.5 px-2.5 sm:py-2 sm:px-4 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-md flex items-center gap-2 sm:gap-3 transition-all cursor-pointer text-slate-700"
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
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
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

            {selectedIds.size > 0 && activeTab === "pending" && (
              <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto">
                <Button
                  onClick={handleBulkUpdate}
                  className="h-9 px-3 bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-medium"
                >
                  Update Vendor ({selectedIds.size})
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
              className="flex max-h-[90vh] w-full max-w-md flex-col rounded-xl bg-white shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b px-5 py-3.5">
                <h2 className="text-lg font-semibold text-slate-900">Filters</h2>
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
                  <label className="text-sm font-semibold text-slate-700">Indent Wise Filter</label>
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
                  <label className="text-sm font-semibold text-slate-700">Location</label>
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

              <div className="flex items-center justify-between border-t px-5 py-3">
                <button
                  type="button"
                  onClick={() => {
                    setIndentFilter("no_filter");
                    setLocationFilter("All");
                  }}
                  className="text-sm font-medium text-slate-600 hover:text-slate-900"
                >
                  Clear All
                </button>
                <button
                  type="button"
                  onClick={() => setFilterDialogOpen(false)}
                  className="h-9 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        )}

        <TabsContent value="pending" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
          <Update3VendorsPending
            pending={pendingRows}
            selectedIds={selectedIds}
            toggleSelection={toggleSelection}
            toggleSelectAll={toggleSelectAll}
            columns={visiblePendingColumnsList}
            editedQuantities={editedQuantities}
            setEditedQuantities={setEditedQuantities}
            page={pendingPage}
            pageSize={pendingPageSize}
            totalCount={pendingCount}
            onPageChange={setPendingPage}
            onPageSizeChange={(s) => { setPendingPageSize(s); setPendingPage(1); }}
            loading={isLoading && activeTab === "pending"}
          />
        </TabsContent>

        <TabsContent value="history" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
          <Update3VendorsHistory
            completed={historyRows}
            columns={visibleHistoryColumnsList}
            isAdmin={isAdmin}
            onEdit={handleOpenEditHistory}
            page={historyPage}
            pageSize={historyPageSize}
            totalCount={historyCount}
            onPageChange={setHistoryPage}
            onPageSizeChange={(s) => { setHistoryPageSize(s); setHistoryPage(1); }}
            loading={isLoading && activeTab === "history"}
          />
        </TabsContent>
      </Tabs>

      {/* MODAL */}
      <Dialog open={open} onOpenChange={(v) => { if (!v) resetForm(); else setOpen(true); }}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-5xl max-h-[85vh] sm:max-h-[90vh] flex flex-col p-0 overflow-hidden border-none shadow-2xl rounded-xl border border-indigo-150">
          <div className="shrink-0 bg-gradient-to-r from-slate-900 to-indigo-950 px-4 sm:px-6 py-4 flex flex-col gap-1">
            <DialogTitle className="text-white text-lg font-bold">Update {numVendors} Vendors</DialogTitle>
            <p className="text-slate-400 text-xs">Enter details for 3 different vendors</p>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
            <div className="flex-1 overflow-y-auto space-y-6 p-4 sm:p-6">
              {selectedRecordsList.length > 1 && (
                <div className="text-xs font-semibold text-amber-700 bg-amber-50 p-3 rounded-lg border border-amber-200">
                  ⚠️ Updating {selectedRecordsList.length} records. The same vendor names and attachments will be applied to all selected items.
                </div>
              )}

              {/* Item Summary */}
              <div className="border border-indigo-100 rounded-xl p-4 bg-indigo-50/15 max-h-60 overflow-y-auto shadow-2xs">
                <h3 className="font-bold text-indigo-950 mb-3 uppercase tracking-wider text-xs">Item Details</h3>
                <div className="space-y-4">
                  {(selectedRecordsList.length > 0 ? selectedRecordsList : currentRecord ? [currentRecord] : []).map((record: any, idx) => (
                    <div key={record.id || idx} className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm pb-4 border-b border-indigo-50/80 last:border-0 last:pb-0">
                      <div>
                        <span className="font-semibold text-indigo-950/70 text-xs">Indent #:</span>
                        <p className="font-bold text-indigo-950 text-sm">{record?.data?.indentNumber || "—"}</p>
                      </div>
                      <div>
                        <span className="font-semibold text-indigo-950/70 text-xs">Item:</span>
                        <p className="font-bold text-indigo-950 text-sm break-words">{record?.data?.itemName || "—"}</p>
                      </div>
                      <div>
                        <span className="font-semibold text-indigo-950/70 text-xs">Quantity:</span>
                        <p className="font-bold text-indigo-950 text-sm">{record?.data?.quantity || "—"}</p>
                      </div>
                      <div>
                        <span className="font-semibold text-indigo-950/70 text-xs">Warehouse:</span>
                        <p className="font-bold text-indigo-950 text-sm">{record?.data?.warehouseLocation || "—"}</p>
                      </div>
                      <div>
                        <span className="font-semibold text-indigo-950/70 text-xs">Created By:</span>
                        <p className="font-bold text-indigo-950 text-sm">{record?.data?.createdBy || "—"}</p>
                      </div>
                      <div>
                        <span className="font-semibold text-indigo-950/70 text-xs">Category:</span>
                        <p className="font-bold text-indigo-950 text-sm">{record?.data?.category || "—"}</p>
                      </div>
                      <div>
                        <span className="font-semibold text-indigo-950/70 text-xs">Lead Time:</span>
                        <p className="font-bold text-indigo-950 text-sm">{record?.data?.leadTime ? `${record.data.leadTime} days` : "—"}</p>
                      </div>
                      <div>
                        <span className="font-semibold text-indigo-950/70 text-xs">Item Code:</span>
                        <p className="font-bold text-indigo-950 text-sm">{record?.data?.itemCode || "—"}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Vendor Forms */}
              {[1, 2, 3].map((num) => (
                <div key={num} className="border border-indigo-100 rounded-xl p-4 bg-white shadow-2xs">
                  <h3 className="font-bold text-indigo-950 mb-4 flex items-center gap-2 uppercase tracking-wider text-xs">
                    <Building2 className="w-5 h-5 text-indigo-600" />
                    Vendor {num}
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor={`vendor${num}Name`}>
                        Vendor Name {num === 1 && <span className="text-red-500">*</span>}
                      </Label>
                      <div className="relative">
                        <Input
                          id={`vendor${num}Name`}
                          placeholder="Type to search vendor..."
                          value={getVendorSearchState(num).search || (formData[`vendor${num}Name` as keyof typeof formData] as string) || ""}
                          onChange={(e) => {
                            const { setSearch, setShow } = getVendorSearchState(num);
                            setSearch(e.target.value);
                            setShow(true);
                            setFormData({ ...formData, [`vendor${num}Name`]: e.target.value });
                          }}
                          onFocus={() => getVendorSearchState(num).setShow(true)}
                          onBlur={() => setTimeout(() => getVendorSearchState(num).setShow(false), 200)}
                          autoComplete="off"
                          required={num === 1}
                        />
                        {getVendorSearchState(num).show && (
                          <div className="absolute z-50 w-full mt-1 bg-white border rounded-md shadow-lg max-h-48 overflow-y-auto">
                            {fuzzyFilter(vendorList, getVendorSearchState(num).search).length > 0 ? (
                              fuzzyFilter(vendorList, getVendorSearchState(num).search).map((v) => (
                                <div
                                  key={v}
                                  className="px-3 py-2 hover:bg-gray-100 cursor-pointer text-sm"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    setFormData({ ...formData, [`vendor${num}Name`]: v });
                                    const { setSearch, setShow } = getVendorSearchState(num);
                                    setSearch(v);
                                    setShow(false);
                                  }}
                                >
                                  {v}
                                </div>
                              ))
                            ) : (
                              <div className="px-3 py-2 text-xs text-slate-500">
                                No matching vendor. Ask an admin to add it under Master &rarr; Vendors first.
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {selectedRecordsList.length <= 1 && (
                      <>
                        <div className="space-y-2">
                          <Label htmlFor={`vendor${num}Rate`}>Rate per Qty</Label>
                          <Input
                            id={`vendor${num}Rate`}
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="0.00"
                            value={(formData[`vendor${num}Rate` as keyof typeof formData] as string) || ""}
                            onChange={(e) => setFormData({ ...formData, [`vendor${num}Rate`]: e.target.value })}
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor={`vendor${num}Terms`}>Payment Terms</Label>
                          <Select
                            value={(formData[`vendor${num}Terms` as keyof typeof formData] as string) || ""}
                            onValueChange={(v) => setFormData({ ...formData, [`vendor${num}Terms`]: v })}
                          >
                            <SelectTrigger className="w-full">
                              <SelectValue placeholder="Select terms" />
                            </SelectTrigger>
                            <SelectContent>
                              {paymentTermsList.map((t) => (
                                <SelectItem key={t} value={t}>{t}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor={`vendor${num}DeliveryDate`}>Expected Delivery</Label>
                          <Input
                            id={`vendor${num}DeliveryDate`}
                            type="date"
                            value={(formData[`vendor${num}DeliveryDate` as keyof typeof formData] as string) || ""}
                            onChange={(e) => setFormData({ ...formData, [`vendor${num}DeliveryDate`]: e.target.value })}
                          />
                        </div>
                      </>
                    )}
                  </div>

                  {selectedRecordsList.length > 1 && (
                    <div className="mt-4 border rounded-lg overflow-x-auto">
                      <Table className="text-sm">
                        <TableHeader className="bg-slate-50 border-b">
                          <TableRow>
                            <TableHead className="min-w-[100px] h-10 py-2">Indent</TableHead>
                            <TableHead className="min-w-[150px] h-10 py-2">Item</TableHead>
                            <TableHead className="min-w-[120px] h-10 py-2">Rate per Qty</TableHead>
                            <TableHead className="min-w-[150px] h-10 py-2">Payment Terms</TableHead>
                            <TableHead className="min-w-[140px] h-10 py-2">Exp. Delivery</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {selectedRecordsList.map((rec: any) => {
                            const bData = bulkVendorData[num]?.[rec.id] || { rate: "", terms: "", deliveryDate: "" };
                            return (
                              <TableRow key={rec.id}>
                                <TableCell className="font-medium whitespace-nowrap py-2">{rec?.data?.indentNumber || "—"}</TableCell>
                                <TableCell className="max-w-[150px] truncate py-2" title={rec?.data?.itemName}>{rec?.data?.itemName || "—"}</TableCell>
                                <TableCell className="py-2">
                                  <Input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    placeholder="0.00"
                                    value={bData.rate}
                                    onChange={(e) => handleBulkVendorChange(num, rec.id, "rate", e.target.value)}
                                    className="h-8 shadow-none"
                                  />
                                </TableCell>
                                <TableCell className="py-2">
                                  <Select
                                    value={bData.terms}
                                    onValueChange={(v) => handleBulkVendorChange(num, rec.id, "terms", v)}
                                  >
                                    <SelectTrigger className="h-8 text-xs shadow-none">
                                      <SelectValue placeholder="Select terms" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {paymentTermsList.map((t) => (
                                        <SelectItem key={t} value={t} className="text-xs">{t}</SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </TableCell>
                                <TableCell className="py-2">
                                  <Input
                                    type="date"
                                    value={bData.deliveryDate}
                                    onChange={(e) => handleBulkVendorChange(num, rec.id, "deliveryDate", e.target.value)}
                                    className="h-8 text-xs px-2 shadow-none"
                                  />
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}

                  <div className="mt-4 space-y-2">
                    <Label>Attachment</Label>
                    <input
                      id={`file-${num}`}
                      type="file"
                      accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                      onChange={(e) => setFormData({ ...formData, [`vendor${num}Attachment`]: e.target.files?.[0] || null })}
                      className="hidden"
                    />
                    <label
                      htmlFor={`file-${num}`}
                      className="flex items-center justify-center w-full p-4 border-2 border-dashed border-indigo-200 bg-indigo-50/10 hover:bg-indigo-50/20 hover:border-indigo-400 transition-all rounded-xl cursor-pointer"
                    >
                      <Upload className="w-5 h-5 mr-2 text-indigo-600" />
                      <span className="text-sm font-semibold text-indigo-900">Click to upload</span>
                    </label>
                    {formData[`vendor${num}Attachment` as keyof typeof formData] && (
                      <div className="mt-2 p-2 bg-indigo-50/30 border border-indigo-100 rounded-xl flex items-center justify-between text-sm">
                        <div className="flex items-center gap-2 text-indigo-950 min-w-0">
                          <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                          <span className="font-medium truncate">
                            {(formData[`vendor${num}Attachment` as keyof typeof formData] as File).name}
                          </span>
                        </div>
                        <button type="button" onClick={() => handleFileRemove(num)} className="text-slate-400 hover:text-red-600 shrink-0">
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              <div className="flex items-center justify-center gap-3 py-2">
                <span className="font-medium text-slate-700">Vendors Filled:</span>
                <div className="flex gap-1">
                  {Array.from({ length: 3 }, (_, i) => (
                    <div
                      key={i}
                      className={`w-3 h-3 rounded-full transition-colors ${i < vendorCount ? "bg-green-600" : "bg-gray-300"}`}
                    />
                  ))}
                </div>
                <span className="font-bold text-slate-900">{vendorCount} / {numVendors}</span>
              </div>

              {submitError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-600 rounded-md text-sm font-medium">
                  ⚠️ {submitError}
                </div>
              )}
            </div>

            <DialogFooter className="shrink-0 border-t border-indigo-100 p-4 flex-col-reverse sm:flex-row gap-2">
              <Button type="button" variant="outline" onClick={resetForm} className="w-full sm:w-auto border-indigo-100">
                Cancel
              </Button>
              <Button
                type="submit"
                className="w-full sm:w-auto bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-bold px-6"
              >
                Submit {numVendors} Vendors
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Admin: Edit History record modal */}
      <Dialog open={openEditModal} onOpenChange={setOpenEditModal}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-2xl max-h-[85vh] flex flex-col p-4 sm:p-6 bg-white">
          <DialogHeader className="shrink-0">
            <DialogTitle className="text-indigo-950">
              Edit Vendor Details — {editingRecord?.data?.indentNumber}
            </DialogTitle>
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
              ⚠️ Agar rate change kiya jo Negotiation me select hua vendor hai, to PO Entry ka Basic/Total Value bhi automatically recalculate ho jayega.
            </p>
          </DialogHeader>
          <div className="flex-1 space-y-5 overflow-y-auto py-2 pr-1 -mr-1">
            {[1, 2, 3].map((num) => (
              <div key={num} className="border border-indigo-100 rounded-xl p-4 bg-indigo-50/10">
                <h4 className="text-xs font-bold text-indigo-900 uppercase tracking-wider mb-3">Vendor {num}</h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-slate-700">Vendor Name</Label>
                    <Input
                      value={(editFormData as any)[`vendor${num}Name`]}
                      onChange={(e) => setEditFormData((prev) => ({ ...prev, [`vendor${num}Name`]: e.target.value }))}
                      className="h-9 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-slate-700">Rate</Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={(editFormData as any)[`vendor${num}Rate`]}
                      onChange={(e) => setEditFormData((prev) => ({ ...prev, [`vendor${num}Rate`]: e.target.value }))}
                      className="h-9 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-slate-700">Payment Term</Label>
                    <Select
                      value={(editFormData as any)[`vendor${num}Terms`]}
                      onValueChange={(v) => setEditFormData((prev) => ({ ...prev, [`vendor${num}Terms`]: v }))}
                    >
                      <SelectTrigger className="h-9 text-sm w-full"><SelectValue placeholder="Select" /></SelectTrigger>
                      <SelectContent>
                        {paymentTermsList.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpenEditModal(false)} disabled={isSavingEdit} className="w-full sm:w-auto">Cancel</Button>
            <Button onClick={handleSaveEditHistory} disabled={isSavingEdit} className="w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white">
              {isSavingEdit ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BackgroundSyncBanner visible={isSavingEdit} />
    </div>
  );
}
