"use client";

import React, { useState, useEffect, useMemo } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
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
  FileText,
  Shield,
  ShieldCheck,
  Loader2,
  Search,
  ClipboardList,
  History as HistoryIcon,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
import NegotiationPending from "./negotiation-pending";
import NegotiationHistory from "./negotiation-history";

const PENDING_COLUMNS = [
  { key: "indentNumber", label: "Indent" },
  { key: "planned3", label: "Planned" },
  { key: "itemName", label: "Item" },
  { key: "quantity", label: "Qty" },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNumber", label: "Indent" },
  { key: "planned3", label: "Planned" },
  { key: "actual3", label: "Actual" },
  { key: "delay3", label: "Delay" },
  { key: "itemName", label: "Item" },
  { key: "quantity", label: "Qty" },
] as const;

const PAYMENT_TERMS = [
  { value: "15", label: "15 days" },
  { value: "30", label: "30 days" },
  { value: "60", label: "60 days" },
  { value: "90", label: "90 days" },
  { value: "advance", label: "Advance" },
  { value: "PI", label: "PI (Proforma Invoice)" },
];

// Module-scope cache + in-flight dedupe for approver options (~150 B).
let cachedApprovers: string[] | null = null;
let approversInFlight: Promise<string[]> | null = null;

async function loadApproverOptions(): Promise<string[]> {
  if (cachedApprovers) return cachedApprovers;
  if (!approversInFlight) {
    approversInFlight = fetch("/api/dropdowns?section=negotiation-options")
      .then((res) => res.json())
      .then((json) => {
        if (!json?.success || !json.data) {
          approversInFlight = null;
          return [];
        }
        const list: string[] = json.data.approvedByOptions || [];
        cachedApprovers = list;
        return list;
      })
      .catch((e) => {
        console.error("Failed to fetch approver options:", e);
        approversInFlight = null;
        return [];
      });
  }
  return approversInFlight;
}

export default function Stage4() {
  const { role, records: recordsAccess } = useAuth();
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");
  const [currentRecord, setCurrentRecord] = useState<any>(null);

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

  // Bulk Negotiate State — map keeps selected rows across page changes.
  const [selectedIndents, setSelectedIndents] = useState<string[]>([]);
  const [selectedRecordsMap, setSelectedRecordsMap] = useState<Map<string, any>>(new Map());
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkRecords, setBulkRecords] = useState<any[]>([]);

  const [formData, setFormData] = useState({
    selectedVendor: "",
    approvedBy: "",
    remarks: "",
  });

  const [approverList, setApproverList] = useState<string[]>([]);

  useEffect(() => {
    if (!open && !bulkModalOpen) return;
    let cancelled = false;
    loadApproverOptions().then((list) => {
      if (!cancelled) setApproverList(list);
    });
    return () => {
      cancelled = true;
    };
  }, [open, bulkModalOpen]);

  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearch = useDebounce(searchTerm, 400);
  const [indentFilter, setIndentFilter] = useState<"no_filter" | "increasing" | "decreasing">("no_filter");
  const warehouseOptions = useWarehouseOptions();
  const [locationFilter, setLocationFilter] = useState("All");
  const [filterDialogOpen, setFilterDialogOpen] = useState(false);
  const activeFilterCount = (indentFilter !== "no_filter" ? 1 : 0) + (locationFilter !== "All" ? 1 : 0);

  const pendingColumnPanel = useColumnVisibility("pfms_negotiation_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_negotiation_cols_history", HISTORY_COLUMNS);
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
    fetch(`/api/negotiation?${qs}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) return;
        if (activeTab === "pending") setPendingRows(json.data || []);
        else setHistoryRows(json.data || []);
        setPendingCount(json.pendingCount || 0);
        setHistoryCount(json.historyCount || 0);
      })
      .catch((e) => {
        if (e.name !== "AbortError") console.error("Fetch error Stage 4:", e);
      })
      .finally(() => setIsLoading(false));
    return () => controller.abort();
  }, [activeTab, pendingPage, historyPage, pendingPageSize, historyPageSize, debouncedSearch, locationFilter, indentFilter, role, recordsAccess, refreshNonce]);

  const fetchData = async () => {
    setRefreshNonce((n) => n + 1);
  };

  const getVendors = (record: any) =>
    Array.from({ length: 3 }, (_, i) => {
      const idx = i + 1;
      const name = record.data[`vendor${idx}Name`];
      if (!name) return null;
      return {
        id: `vendor${idx}`,
        name,
        rate: record.data[`vendor${idx}Rate`],
        terms: record.data[`vendor${idx}Terms`],
        delivery: record.data[`vendor${idx}DeliveryDate`],
        warrantyType: record.data[`vendor${idx}WarrantyType`],
        warrantyFrom: record.data[`vendor${idx}WarrantyFrom`],
        warrantyTo: record.data[`vendor${idx}WarrantyTo`],
        attachment: record.data[`vendor${idx}Attachment`],
      };
    }).filter(Boolean);

  const handleOpenForm = (record: any) => {
    setCurrentRecord(record);
    setSelectedRecordsMap((prev) => {
      const next = new Map(prev);
      next.set(record.id, record);
      return next;
    });
    setFormData({ selectedVendor: "", approvedBy: "", remarks: "" });
    setOpen(true);
  };

  const submitNegotiation = async (recordsToProcess: any[], data: typeof formData) => {
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const firstRecord = recordsToProcess[0];
      if (!firstRecord) throw new Error("No record found");
      const currentVendors = getVendors(firstRecord);
      const selectedVendorObj = currentVendors.find((v: any) => v && v.id === data.selectedVendor);
      const selectedVendorName = selectedVendorObj ? selectedVendorObj.name : data.selectedVendor;

      const res = await fetch("/api/negotiation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "insertNegotiation",
          idsToProcess: recordsToProcess.map((r) => r.id),
          submissionData: {
            selectedVendorName,
            finalApprovedBy: data.approvedBy,
            negotiationRemarks: data.remarks,
          },
        }),
      });

      const result = await res.json();
      if (!result.success) throw new Error(result.error || "Negotiation failed");

      invalidateSidebarCounts();
      await fetchData();
      return true;
    } catch (err: any) {
      console.error("Stage 4 Submit Error:", err);
      setSubmitError(err.message || "Something went wrong during submission");
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentRecord || !formData.selectedVendor || !formData.approvedBy) return;
    const success = await submitNegotiation([currentRecord], formData);
    if (success) resetForm();
  };

  const resetForm = () => {
    setOpen(false);
    setCurrentRecord(null);
    setFormData({ selectedVendor: "", approvedBy: "", remarks: "" });
  };

  const toggleIndentSelection = (record: any) => {
    setSelectedIndents((prev) =>
      prev.includes(record.id) ? prev.filter((id) => id !== record.id) : [...prev, record.id]
    );
    setSelectedRecordsMap((prev) => {
      const next = new Map(prev);
      if (next.has(record.id)) next.delete(record.id);
      else next.set(record.id, record);
      return next;
    });
  };

  const toggleSelectAll = () => {
    const allSelected = pendingRows.length > 0 && pendingRows.every((r) => selectedIndents.includes(r.id));
    if (allSelected) {
      const drop = new Set(pendingRows.map((r) => r.id));
      setSelectedIndents((prev) => prev.filter((id) => !drop.has(id)));
      setSelectedRecordsMap((prev) => {
        const next = new Map(prev);
        drop.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      const addIds = pendingRows.map((r) => r.id);
      setSelectedIndents((prev) => Array.from(new Set([...prev, ...addIds])));
      setSelectedRecordsMap((prev) => {
        const next = new Map(prev);
        pendingRows.forEach((r) => next.set(r.id, r));
        return next;
      });
    }
  };

  const getCommonVendors = (records: any[]) => {
    if (records.length === 0) return [];
    const vendorNameSets = records.map((record) =>
      getVendors(record).map((v: any) => v?.name).filter(Boolean)
    );
    const commonNames = vendorNameSets.reduce((acc, names) => acc.filter((name) => names.includes(name)));
    return getVendors(records[0]).filter((v: any) => v && commonNames.includes(v.name));
  };

  const getAllVendorsForComparison = (records: any[]) => {
    if (records.length === 0) return [];
    const vendorNameSets = records.map((record) =>
      getVendors(record).map((v: any) => v?.name).filter(Boolean)
    );
    const commonNames = vendorNameSets.reduce((acc, names) => acc.filter((name) => names.includes(name)));
    const allVendors: any[] = [];
    records.forEach((record) => {
      getVendors(record).forEach((v: any) => {
        if (v && commonNames.includes(v.name)) {
          allVendors.push({ ...v, indentNumber: record.data?.indentNumber || record.id });
        }
      });
    });
    return allVendors;
  };

  const handleOpenBulkModal = () => {
    const records = selectedIndents.map((id) => selectedRecordsMap.get(id)).filter(Boolean);
    setBulkRecords(records);
    setFormData({ selectedVendor: "", approvedBy: "", remarks: "" });
    setBulkModalOpen(true);
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bulkRecords.length === 0 || !formData.selectedVendor || !formData.approvedBy) return;
    const success = await submitNegotiation(bulkRecords, formData);
    if (success) {
      setBulkModalOpen(false);
      setSelectedIndents([]);
      setSelectedRecordsMap(new Map());
      setBulkRecords([]);
      setFormData({ selectedVendor: "", approvedBy: "", remarks: "" });
    }
  };

  const vendors = currentRecord ? getVendors(currentRecord) : [];

  return (
    <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
      {submitError && (
        <div className="shrink-0 p-3 bg-red-50 border border-red-200 text-red-600 rounded-lg text-sm flex items-center gap-2">
          <span className="font-medium">Error:</span> {submitError}
        </div>
      )}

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
                <HistoryIcon className="w-5 h-5 opacity-80 shrink-0" />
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

            {selectedIndents.length >= 2 && activeTab === "pending" && (
              <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto">
                <Button
                  onClick={handleOpenBulkModal}
                  className="h-9 px-3 bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-medium"
                >
                  Bulk Negotiate ({selectedIndents.length})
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
          <NegotiationPending
            pending={pendingRows}
            selectedIndents={selectedIndents}
            toggleIndentSelection={toggleIndentSelection}
            toggleSelectAll={toggleSelectAll}
            columns={visiblePendingColumnsList}
            handleOpenForm={handleOpenForm}
            getVendors={getVendors}
            paymentTerms={PAYMENT_TERMS}
            page={pendingPage}
            pageSize={pendingPageSize}
            totalCount={pendingCount}
            onPageChange={setPendingPage}
            onPageSizeChange={(s) => { setPendingPageSize(s); setPendingPage(1); }}
            loading={isLoading && activeTab === "pending"}
          />
        </TabsContent>

        <TabsContent value="history" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
          <NegotiationHistory
            completed={historyRows}
            columns={visibleHistoryColumnsList}
            page={historyPage}
            pageSize={historyPageSize}
            totalCount={historyCount}
            onPageChange={setHistoryPage}
            onPageSizeChange={(s) => { setHistoryPageSize(s); setHistoryPage(1); }}
            loading={isLoading && activeTab === "history"}
          />
        </TabsContent>
      </Tabs>

      {/* SINGLE NEGOTIATE MODAL */}
      <Dialog open={open} onOpenChange={(v) => { if (!v) resetForm(); else setOpen(true); }}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-5xl max-h-[85vh] sm:max-h-[90vh] flex flex-col p-0 overflow-hidden border-none shadow-2xl rounded-xl border border-indigo-150">
          <div className="shrink-0 bg-gradient-to-r from-slate-900 to-indigo-950 px-4 sm:px-6 py-4">
            <DialogTitle className="text-white text-lg font-bold">Vendor Negotiation &amp; Final Selection</DialogTitle>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
            <div className="flex-1 overflow-y-auto space-y-6 p-4 sm:p-6">
              <div className="space-y-3 border-b border-indigo-100 pb-4">
                <Label className="text-sm font-bold text-indigo-900 uppercase tracking-wider">
                  Select Vendor <span className="text-red-500">*</span>
                </Label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {vendors.map((v: any) => (
                    <label
                      key={v.id}
                      className={`flex items-center p-3 border rounded-xl cursor-pointer transition-all ${
                        formData.selectedVendor === v.id
                          ? "border-emerald-500 bg-emerald-50 text-emerald-950 shadow-xs font-bold"
                          : "border-indigo-100 bg-white hover:border-indigo-200 hover:bg-indigo-50/10 text-slate-700"
                      }`}
                    >
                      <input
                        type="radio"
                        name="selectedVendor"
                        value={v.id}
                        checked={formData.selectedVendor === v.id}
                        onChange={(e) => setFormData({ ...formData, selectedVendor: e.target.value })}
                        className="mr-3"
                      />
                      <span className="text-sm break-words">{v.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="approvedBy" className="text-[11px] font-bold text-indigo-900 uppercase tracking-wider ml-1">
                  Approved By <span className="text-red-500">*</span>
                </Label>
                <Select value={formData.approvedBy} onValueChange={(v) => setFormData({ ...formData, approvedBy: v })} required>
                  <SelectTrigger className="border-indigo-150 focus:ring-indigo-500 w-full">
                    <SelectValue placeholder="Select approver..." />
                  </SelectTrigger>
                  <SelectContent>
                    {approverList.map((a) => (
                      <SelectItem key={a} value={a}>{a}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="border border-indigo-100 rounded-xl p-4 bg-indigo-50/15 shadow-2xs">
                <h3 className="font-bold text-indigo-950 mb-3 uppercase tracking-wider text-xs">Item Details</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                  <div>
                    <span className="font-semibold text-indigo-950/70 text-xs">Indent #:</span>
                    <p className="font-bold text-indigo-950 text-sm">{currentRecord?.data?.indentNumber || "—"}</p>
                  </div>
                  <div>
                    <span className="font-semibold text-indigo-950/70 text-xs">Item:</span>
                    <p className="font-bold text-indigo-950 text-sm break-words">{currentRecord?.data?.itemName || "—"}</p>
                  </div>
                  <div>
                    <span className="font-semibold text-indigo-950/70 text-xs">Quantity:</span>
                    <p className="font-bold text-indigo-950 text-sm">{currentRecord?.data?.quantity || "—"}</p>
                  </div>
                </div>
              </div>

              <div className="border border-indigo-100 rounded-xl overflow-hidden shadow-xs bg-white">
                <div className="p-4 border-b border-indigo-100 bg-indigo-50/50">
                  <h3 className="font-bold text-indigo-950 text-sm uppercase tracking-wider">Vendor Comparison Sheet</h3>
                </div>
                <div className="p-4 overflow-x-auto">
                  <Table>
                    <TableHeader className="bg-indigo-50/20 border-b border-indigo-100">
                      <TableRow className="hover:bg-transparent border-b border-indigo-100">
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Vendor Name</TableHead>
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Rate</TableHead>
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Payment Terms</TableHead>
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Exp. Delivery</TableHead>
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Warranty</TableHead>
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Attachment</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {vendors.map((v: any) => {
                        const isSelectedVendor = formData.selectedVendor === v.id;
                        return (
                          <TableRow
                            key={v.id}
                            className={cn(
                              "transition-all border-b border-indigo-50 last:border-0 odd:bg-white even:bg-indigo-50/10 hover:bg-indigo-50/20",
                              isSelectedVendor && "bg-emerald-50/45 text-emerald-950 font-bold border-l-2 border-l-emerald-500"
                            )}
                          >
                            <TableCell className="font-semibold text-indigo-950 whitespace-nowrap">{v.name}</TableCell>
                            <TableCell className="font-semibold text-slate-700 whitespace-nowrap">₹{v.rate || "-"}</TableCell>
                            <TableCell className="text-slate-600 font-medium whitespace-nowrap">
                              {PAYMENT_TERMS.find((t) => t.value === v.terms)?.label || v.terms || "-"}
                            </TableCell>
                            <TableCell className="text-slate-600 font-medium whitespace-nowrap">
                              {v.delivery ? new Date(v.delivery).toLocaleDateString("en-IN") : "-"}
                            </TableCell>
                            <TableCell className="text-slate-600 font-medium whitespace-nowrap">
                              {v.warrantyType ? (
                                <div className="flex items-center gap-1 text-xs">
                                  {v.warrantyType === "warranty" ? (
                                    <Shield className="w-3.5 h-3.5 text-indigo-600" />
                                  ) : (
                                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                                  )}
                                  <span className="capitalize font-semibold text-indigo-950">{v.warrantyType}</span>
                                </div>
                              ) : "-"}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              {v.attachment ? (
                                <a href={typeof v.attachment === "string" ? v.attachment : undefined} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-indigo-600 hover:underline text-xs font-semibold">
                                  <FileText className="w-3.5 h-3.5" />
                                  <span>View File</span>
                                </a>
                              ) : "-"}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="remarks" className="text-[11px] font-bold text-indigo-900 uppercase tracking-wider ml-1">Negotiation Remarks</Label>
                <Textarea
                  id="remarks"
                  value={formData.remarks}
                  onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                  placeholder="Any special terms, discounts, or notes..."
                  className="min-h-24 border-indigo-150 focus-visible:ring-indigo-500"
                />
              </div>
            </div>

            <DialogFooter className="shrink-0 border-t border-indigo-100 p-4 flex-col-reverse sm:flex-row gap-2">
              <Button type="button" variant="outline" onClick={resetForm} disabled={isSubmitting} className="w-full sm:w-auto border-indigo-100">
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting || !formData.selectedVendor || !formData.approvedBy}
                className="w-full sm:w-auto bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-bold px-6"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Saving...
                  </>
                ) : "Confirm & Proceed"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* BULK NEGOTIATE MODAL */}
      <Dialog open={bulkModalOpen} onOpenChange={setBulkModalOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-5xl max-h-[85vh] sm:max-h-[90vh] flex flex-col p-0 overflow-hidden border-none shadow-2xl rounded-xl border border-indigo-150">
          <div className="shrink-0 bg-gradient-to-r from-slate-900 to-indigo-950 px-4 sm:px-6 py-4">
            <DialogTitle className="text-white text-lg font-bold">Bulk Vendor Negotiation &amp; Final Selection</DialogTitle>
            <p className="text-slate-400 text-xs">Applying negotiation to {bulkRecords.length} items</p>
          </div>

          <form onSubmit={handleBulkSubmit} className="flex flex-col flex-1 min-h-0">
            <div className="flex-1 overflow-y-auto space-y-6 p-4 sm:p-6">
              <div className="space-y-3 border-b border-indigo-100 pb-4">
                <Label className="text-sm font-bold text-indigo-900 uppercase tracking-wider">
                  Select Vendor <span className="text-red-500">*</span>
                </Label>
                {(() => {
                  const commonVendors = getCommonVendors(bulkRecords);
                  if (commonVendors.length === 0 && bulkRecords.length > 0) {
                    return (
                      <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg text-yellow-800 text-sm font-semibold">
                        ⚠️ No common vendors found across selected items. Please select items with at least one common vendor.
                      </div>
                    );
                  }
                  return (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {commonVendors.map((v: any) => (
                        <label
                          key={v.id}
                          className={`flex items-center p-3 border rounded-xl cursor-pointer transition-all ${
                            formData.selectedVendor === v.id
                              ? "border-emerald-500 bg-emerald-50 text-emerald-950 shadow-xs font-bold"
                              : "border-indigo-100 bg-white hover:border-indigo-200 hover:bg-indigo-50/10 text-slate-700"
                          }`}
                        >
                          <input
                            type="radio"
                            name="bulkSelectedVendor"
                            value={v.id}
                            checked={formData.selectedVendor === v.id}
                            onChange={(e) => setFormData({ ...formData, selectedVendor: e.target.value })}
                            className="mr-3"
                          />
                          <span className="text-sm break-words">{v.name}</span>
                        </label>
                      ))}
                    </div>
                  );
                })()}
              </div>

              <div className="space-y-2">
                <Label htmlFor="bulkApprovedBy" className="text-[11px] font-bold text-indigo-900 uppercase tracking-wider ml-1">
                  Approved By <span className="text-red-500">*</span>
                </Label>
                <Select value={formData.approvedBy} onValueChange={(v) => setFormData({ ...formData, approvedBy: v })} required>
                  <SelectTrigger className="border-indigo-150 focus:ring-indigo-500 w-full">
                    <SelectValue placeholder="Select approver..." />
                  </SelectTrigger>
                  <SelectContent>
                    {approverList.map((a) => (
                      <SelectItem key={a} value={a}>{a}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="border border-indigo-100 rounded-xl p-4 bg-indigo-50/15 max-h-60 overflow-auto shadow-2xs">
                <h3 className="font-bold text-indigo-950 mb-3 uppercase tracking-wider text-xs">Item Details ({bulkRecords.length} items selected)</h3>
                <Table>
                  <TableHeader className="bg-indigo-50/20 border-b border-indigo-100">
                    <TableRow className="hover:bg-transparent border-b border-indigo-100">
                      <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Indent #</TableHead>
                      <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Item</TableHead>
                      <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Quantity</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {bulkRecords.map((record) => (
                      <TableRow key={record.id} className="border-b border-indigo-50 last:border-0 hover:bg-indigo-50/10">
                        <TableCell className="font-semibold text-indigo-950 whitespace-nowrap">{record.data?.indentNumber || "—"}</TableCell>
                        <TableCell className="text-slate-600 font-semibold">{record.data?.itemName || "—"}</TableCell>
                        <TableCell className="text-slate-600 font-medium">{record.data?.quantity || "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="border border-indigo-100 rounded-xl overflow-hidden bg-white shadow-xs">
                <div className="p-4 border-b border-indigo-100 bg-indigo-50/50">
                  <h3 className="font-bold text-indigo-950 text-sm uppercase tracking-wider">Vendor Comparison Sheet (Common Vendors)</h3>
                </div>
                <div className="p-4 overflow-x-auto">
                  <Table>
                    <TableHeader className="bg-indigo-50/20 border-b border-indigo-100">
                      <TableRow className="hover:bg-transparent border-b border-indigo-100">
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Indent #</TableHead>
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Vendor Name</TableHead>
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Rate</TableHead>
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Payment Terms</TableHead>
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Exp. Delivery</TableHead>
                        <TableHead className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Attachment</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {getAllVendorsForComparison(bulkRecords).map((v: any, index: number) => {
                        const isSelectedVendor = formData.selectedVendor === v.id;
                        return (
                          <TableRow
                            key={`${v.indentNumber}-${v.id}-${index}`}
                            className={cn(
                              "transition-all border-b border-indigo-50 last:border-0 odd:bg-white even:bg-indigo-50/10 hover:bg-indigo-50/20",
                              isSelectedVendor && "bg-emerald-50/45 text-emerald-950 font-bold border-l-2 border-l-emerald-500"
                            )}
                          >
                            <TableCell className="font-semibold text-indigo-950 whitespace-nowrap">{v.indentNumber}</TableCell>
                            <TableCell className="font-semibold text-indigo-950 whitespace-nowrap">{v.name}</TableCell>
                            <TableCell className="font-semibold text-slate-700 whitespace-nowrap">₹{v.rate || "-"}</TableCell>
                            <TableCell className="text-slate-600 font-medium whitespace-nowrap">
                              {PAYMENT_TERMS.find((t) => t.value === v.terms)?.label || v.terms || "-"}
                            </TableCell>
                            <TableCell className="text-slate-600 font-medium whitespace-nowrap">
                              {v.delivery ? new Date(v.delivery).toLocaleDateString("en-IN") : "-"}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              {v.attachment ? (
                                <a href={typeof v.attachment === "string" ? v.attachment : undefined} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-indigo-600 hover:underline text-xs font-semibold">
                                  <FileText className="w-3.5 h-3.5" />
                                  <span>View</span>
                                </a>
                              ) : "-"}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="bulkRemarks" className="text-[11px] font-bold text-indigo-900 uppercase tracking-wider ml-1">Negotiation Remarks</Label>
                <Textarea
                  id="bulkRemarks"
                  value={formData.remarks}
                  onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                  placeholder="Any special terms, discounts, or notes..."
                  className="min-h-24 border-indigo-150 focus-visible:ring-indigo-500"
                />
              </div>

              {submitError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-600 rounded-lg text-sm font-semibold">
                  ⚠️ {submitError}
                </div>
              )}
            </div>

            <DialogFooter className="shrink-0 border-t border-indigo-100 p-4 flex-col-reverse sm:flex-row gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setBulkModalOpen(false);
                  setFormData({ selectedVendor: "", approvedBy: "", remarks: "" });
                }}
                disabled={isSubmitting}
                className="w-full sm:w-auto border-indigo-100"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting || !formData.selectedVendor || !formData.approvedBy || getCommonVendors(bulkRecords).length === 0}
                className="w-full sm:w-auto bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-bold px-6"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Saving {bulkRecords.length} items...
                  </>
                ) : (
                  `Confirm & Proceed (${bulkRecords.length} items)`
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
