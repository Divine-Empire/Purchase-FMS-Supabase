"use client";

import React, { useState, useEffect, useMemo } from "react";
import { toast } from "sonner";
import {
  Loader2,
  Search,
  Download,
  SlidersHorizontal,
  X,
  ClipboardList,
  History as HistoryIcon,
} from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { cn, formatDateTimeDash } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
import TransporterFollowUpPending from "./transporter-follow-up-pending";
import TransporterFollowUpHistory from "./transporter-follow-up-history";

const PENDING_COLUMNS = [
  { key: "indentNumber", label: "Indent No" },
  { key: "plannedDate", label: "Planned" },
  { key: "itemName", label: "Item Name" },
  { key: "expectedDeliveryDate", label: "Expected Date" },
  { key: "totalFollowUps", label: "Total Follow-Ups" },
  { key: "lastFollowUpDate", label: "Last Follow-Up Date" },
  { key: "nextFollowUpDate", label: "Next Follow-Up Date" },
  { key: "remarks", label: "Remarks" },
  { key: "liftNo", label: "Unit Tracking No." },
  { key: "vendorName", label: "Vendor Name" },
  { key: "poNumber", label: "PO Number" },
  { key: "liftingQty", label: "Dispatch Qty" },
  { key: "transporterName", label: "Transporter Name" },
  { key: "freightAmt", label: "Freight Amt" },
  { key: "vehicleNo", label: "Vehicle No" },
  { key: "contactNo", label: "Contact Number" },
  { key: "lrNo", label: "LR No." },
  { key: "lrCopy", label: "LR Copy" },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNumber", label: "Indent No" },
  { key: "plannedDate", label: "Planned" },
  { key: "actualDate", label: "Actual" },
  { key: "delay", label: "Delay" },
  { key: "itemName", label: "Item Name" },
  { key: "expectedDeliveryDate", label: "Expected Date" },
  { key: "totalFollowUps", label: "Total Follow-Ups" },
  { key: "lastFollowUpDate", label: "Last Follow-Up Date" },
  { key: "nextFollowUpDate", label: "Next Follow-Up Date" },
  { key: "remarks", label: "Remarks" },
  { key: "liftNo", label: "Unit Tracking No." },
  { key: "vendorName", label: "Vendor Name" },
  { key: "poNumber", label: "PO Number" },
  { key: "liftingQty", label: "Dispatch Qty" },
  { key: "transporterName", label: "Transporter Name" },
  { key: "freightAmt", label: "Freight Amt" },
  { key: "vehicleNo", label: "Vehicle No" },
  { key: "contactNo", label: "Contact Number" },
  { key: "lrNo", label: "LR No." },
  { key: "lrCopy", label: "LR Copy" },
] as const;

const formatDateDash = (date: any) => formatDateTimeDash(date);

export default function TransporterFollowUp() {
  const { role, records: recordsAccess } = useAuth();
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
  const [isExporting, setIsExporting] = useState(false);
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");
  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearch = useDebounce(searchTerm, 400);

  const [indentFilter, setIndentFilter] = useState<"no_filter" | "increasing" | "decreasing">("no_filter");
  const warehouseOptions = useWarehouseOptions();
  const [locationFilter, setLocationFilter] = useState("All");
  const [filterDialogOpen, setFilterDialogOpen] = useState(false);
  const activeFilterCount = (indentFilter !== "no_filter" ? 1 : 0) + (locationFilter !== "All" ? 1 : 0);

  // Modal State
  const [open, setOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<any | null>(null);
  const [formData, setFormData] = useState({
    status: "",
    remarks: "",
    expectedDate: "",
    expectedDelivery: "",
  });

  // Selection State — map keeps full records across page changes.
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());
  const [selectedRecordsMap, setSelectedRecordsMap] = useState<Map<string, any>>(new Map());
  const [isBulkMode, setIsBulkMode] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  // Column visibility (persisted per tab).
  const pendingColumnPanel = useColumnVisibility("pfms_transporter_follow_up_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_transporter_follow_up_cols_history", HISTORY_COLUMNS);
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
    fetch(`/api/transporter-follow-up?${qs}`, { signal: controller.signal })
      .then((res) => res.json())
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
      .catch((e) => {
        if (e.name !== "AbortError") {
          console.error("Fetch error:", e);
          toast.error("Failed to load data");
        }
      })
      .finally(() => setIsLoading(false));
    return () => controller.abort();
  }, [activeTab, pendingPage, historyPage, pendingPageSize, historyPageSize, debouncedSearch, locationFilter, indentFilter, role, recordsAccess, refreshNonce]);

  const fetchData = async () => {
    setRefreshNonce((n) => n + 1);
  };

  const handleOpenForm = (record: any) => {
    setSelectedRecord(record);
    setFormData({ status: "", remarks: "", expectedDate: "", expectedDelivery: "" });
    setIsBulkMode(false);
    setBulkError(null);
    setOpen(true);
  };

  const selectedBulkItems = useMemo(
    () => Array.from(selectedRows).map((id) => selectedRecordsMap.get(id)).filter(Boolean),
    [selectedRows, selectedRecordsMap]
  );

  const validateBulkSelection = (items: any[]) => {
    if (items.length <= 1) return true;
    const vendor = items[0].data.vendorName;
    const po = items[0].data.poNumber;
    for (let i = 1; i < items.length; i++) {
      if (items[i].data.vendorName !== vendor || items[i].data.poNumber !== po) {
        return false;
      }
    }
    return true;
  };

  const handleBulkOpen = () => {
    if (selectedBulkItems.length === 0) return;
    if (!validateBulkSelection(selectedBulkItems)) {
      toast.error("Vendor and PO No. didn't match");
      setBulkError("Vendor and PO Number mismatch. Cannot submit.");
    } else {
      setBulkError(null);
    }
    setSelectedRecord(selectedBulkItems[0]);
    setFormData({ status: "", remarks: "", expectedDate: "", expectedDelivery: "" });
    setIsBulkMode(true);
    setOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecord && !isBulkMode) return;
    if (isBulkMode && bulkError) {
      toast.error(bulkError);
      return;
    }
    if (!formData.status) {
      toast.error("Status is required");
      return;
    }
    if (formData.status === "Intransit") {
      if (!formData.expectedDate) {
        toast.error("Next Follow-Up is required when status is Intransit");
        return;
      }
      if (!formData.expectedDelivery) {
        toast.error("Expected Delivery is required when status is Intransit");
        return;
      }
    }

    setIsSubmitting(true);
    const toastId = toast.loading(isBulkMode ? "Recording Bulk Follow-Up..." : "Recording Follow-Up...");

    try {
      const recordsToProcess = isBulkMode ? selectedBulkItems : [selectedRecord];
      const res = await fetch("/api/transporter-follow-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: formData.status,
          remarks: formData.remarks,
          expectedDate: formData.expectedDate,
          expectedDelivery: formData.expectedDelivery,
          records: recordsToProcess,
        }),
      });

      if (!res.ok) throw new Error(`Request failed with status ${res.status}`);
      const result = await res.json();
      if (!result.success) throw new Error(result.error || "Update failed");

      invalidateSidebarCounts();
      toast.success("Follow-Up Recorded!", { id: toastId });
      setOpen(false);
      if (isBulkMode) {
        setSelectedRows(new Set());
        setSelectedRecordsMap(new Map());
        setIsBulkMode(false);
      }
      fetchData();
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || "Failed", { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleRow = (record: any) => {
    setSelectedRows((prev) => {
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
  };

  const toggleAll = () => {
    const allSelected = pendingRows.length > 0 && pendingRows.every((r) => selectedRows.has(r.id));
    if (allSelected) {
      setSelectedRows((prev) => {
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
      setSelectedRows((prev) => {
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
  };

  const safeValue = (val: any) => {
    if (val === undefined || val === null || val === "-" || val === "") return "-";
    return String(val);
  };

  const handleExportPendingCSV = async () => {
    setIsExporting(true);
    try {
      const qs = new URLSearchParams({
        tab: "pending",
        export: "true",
        search: debouncedSearch,
        location: locationFilter,
        indentFilter,
        role: role || "",
        records: recordsAccess || "",
      });
      const res = await fetch(`/api/transporter-follow-up?${qs}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to fetch export data");
      const rows: any[] = json.data || [];

      const headers = visiblePendingColumnsList.map((c) => c.label);
      const rowData = rows.map((record) =>
        visiblePendingColumnsList.map((col) => {
          const val = record.data[col.key];
          if (["plannedDate", "expectedDeliveryDate", "lastFollowUpDate", "nextFollowUpDate"].includes(col.key)) {
            return formatDateDash(val);
          }
          return val === undefined || val === null || String(val).trim() === "" ? "-" : String(val);
        })
      );

      const escapeCSV = (val: any) => {
        const clean = val === undefined || val === null ? "" : String(val);
        if (clean.includes(",") || clean.includes('"') || clean.includes("\n") || clean.includes("\r")) {
          return `"${clean.replace(/"/g, '""')}"`;
        }
        return clean;
      };

      const csvContent = [
        headers.map(escapeCSV).join(","),
        ...rowData.map((row) => row.map(escapeCSV).join(",")),
      ].join("\r\n");

      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("download", `Pending_Transporter_FollowUp_${new Date().toISOString().split("T")[0]}.csv`);
      link.style.visibility = "hidden";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success(`Exported ${rows.length} pending records`);
    } catch (error: any) {
      console.error("Export CSV error:", error);
      toast.error(error.message || "Failed to export CSV file");
    } finally {
      setIsExporting(false);
    }
  };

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
                placeholder="Search Indent, Item, Vendor, Transporter, LR..."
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

            <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto">
              {activeTab === "pending" && selectedRows.size > 1 && (
                <Button
                  size="sm"
                  className="h-9 px-3 bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-medium"
                  onClick={handleBulkOpen}
                >
                  Bulk Follow-Up ({selectedRows.size})
                </Button>
              )}

              {activeTab === "pending" && (
                <Button
                  onClick={handleExportPendingCSV}
                  disabled={isExporting}
                  size="sm"
                  variant="outline"
                  className="h-9 px-3 gap-1.5 border-input bg-card hover:bg-accent font-medium"
                >
                  {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  Export CSV
                </Button>
              )}
            </div>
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
          <TransporterFollowUpPending
            pending={pendingRows}
            selectedRows={selectedRows}
            toggleAll={toggleAll}
            toggleRow={toggleRow}
            handleOpenForm={handleOpenForm}
            columns={visiblePendingColumnsList}
            safeValue={safeValue}
            page={pendingPage}
            pageSize={pendingPageSize}
            totalCount={pendingCount}
            onPageChange={setPendingPage}
            onPageSizeChange={(s) => { setPendingPageSize(s); setPendingPage(1); }}
            loading={isLoading && activeTab === "pending"}
          />
        </TabsContent>

        <TabsContent value="history" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
          <TransporterFollowUpHistory
            completed={historyRows}
            columns={visibleHistoryColumnsList}
            safeValue={safeValue}
            page={historyPage}
            pageSize={historyPageSize}
            totalCount={historyCount}
            onPageChange={setHistoryPage}
            onPageSizeChange={(s) => { setHistoryPageSize(s); setHistoryPage(1); }}
            loading={isLoading && activeTab === "history"}
          />
        </TabsContent>
      </Tabs>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-2xl max-h-[85vh] flex flex-col p-4 sm:p-6">
          <DialogHeader className="shrink-0">
            <DialogTitle>{isBulkMode ? `Bulk Follow-Up (${selectedRows.size} items)` : "Transport Follow-Up"}</DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 gap-4">
            <div className="flex-1 overflow-y-auto space-y-4 py-1 pr-1 -mr-1">
              {bulkError && (
                <div className="bg-red-50 text-red-600 p-3 rounded-md text-sm border border-red-200">
                  {bulkError}
                </div>
              )}

              {isBulkMode ? (
                <div className="border rounded-md overflow-hidden">
                  <div className="bg-gray-50 px-4 py-2 border-b text-sm font-medium flex flex-wrap justify-between gap-2">
                    <span>Selected Items ({selectedBulkItems.length})</span>
                    <span className="text-gray-500 font-normal">
                      Vendor: {selectedRecord?.data.vendorName} | PO: {selectedRecord?.data.poNumber}
                    </span>
                  </div>
                  <div className="max-h-40 overflow-auto p-2 bg-slate-50">
                    <table className="w-full text-sm min-w-[420px]">
                      <thead>
                        <tr className="text-left text-gray-500 border-b">
                          <th className="pb-1 pr-2 font-medium">Indent No</th>
                          <th className="pb-1 pr-2 font-medium">Unit Tracking No.</th>
                          <th className="pb-1 pr-2 font-medium">Transporter</th>
                          <th className="pb-1 font-medium">Vehicle</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedBulkItems.map((r) => (
                          <tr key={r.id} className="border-b last:border-0 border-gray-100">
                            <td className="py-1 pr-2 font-mono">{r.data.indentNumber}</td>
                            <td className="py-1 pr-2 font-mono">{r.data.liftNo}</td>
                            <td className="py-1 pr-2 truncate max-w-[140px]" title={r.data.transporterName}>{r.data.transporterName}</td>
                            <td className="py-1">{r.data.vehicleNo}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs text-gray-500">Transporter Name</Label>
                      <div className="p-2 bg-gray-50 rounded text-sm font-medium truncate">
                        {selectedRecord?.data.transporterName || "-"}
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs text-gray-500">Vehicle Number</Label>
                      <div className="p-2 bg-gray-50 rounded text-sm font-medium">
                        {selectedRecord?.data.vehicleNo || "-"}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs text-gray-500">Contact Number</Label>
                      <div className="p-2 bg-gray-50 rounded text-sm font-medium">
                        {selectedRecord?.data.contactNo || "-"}
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs text-gray-500">Unit Tracking No.</Label>
                      <div className="p-2 bg-gray-50 rounded text-sm font-medium font-mono">
                        {selectedRecord?.data.liftNo || "-"}
                      </div>
                    </div>
                  </div>

                  <div>
                    <Label className="text-xs text-gray-500">Indent Number</Label>
                    <div className="p-2 bg-gray-50 rounded text-sm font-medium font-mono">
                      {selectedRecord?.data.indentNumber || "-"}
                    </div>
                  </div>
                </>
              )}

              <div className="p-4 bg-white border rounded-md shadow-sm space-y-3">
                <h3 className="text-sm font-semibold text-gray-700">Update Status</h3>
                <div className={cn("grid grid-cols-1 gap-3", formData.status === "Intransit" ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
                  <div>
                    <Label className="text-xs mb-1 block">Status <span className="text-red-500">*</span></Label>
                    <Select value={formData.status} onValueChange={(v) => setFormData({ ...formData, status: v })}>
                      <SelectTrigger className="h-9 w-full">
                        <SelectValue placeholder="Select status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Intransit">Intransit</SelectItem>
                        <SelectItem value="Received">Received</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {formData.status === "Intransit" && (
                    <>
                      <div>
                        <Label className="text-xs mb-1 block">Next Follow-Up <span className="text-red-500">*</span></Label>
                        <Input
                          type="date"
                          value={formData.expectedDate}
                          onChange={(e) => setFormData({ ...formData, expectedDate: e.target.value })}
                          required
                          className="h-9"
                        />
                      </div>
                      <div>
                        <Label className="text-xs mb-1 block">Expected Delivery <span className="text-red-500">*</span></Label>
                        <Input
                          type="date"
                          value={formData.expectedDelivery}
                          onChange={(e) => setFormData({ ...formData, expectedDelivery: e.target.value })}
                          required
                          className="h-9"
                        />
                      </div>
                    </>
                  )}
                </div>

                <div>
                  <Label className="text-xs mb-1 block">Remarks</Label>
                  <Textarea
                    value={formData.remarks}
                    onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                    placeholder="Enter any remarks..."
                    rows={2}
                    className="resize-none"
                  />
                </div>
              </div>
            </div>

            <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2 border-t">
              <Button type="button" variant="outline" onClick={() => setOpen(false)} className="w-full sm:w-auto">
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting || !!bulkError} className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white">
                {isSubmitting ? "Submitting..." : "Submit"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
