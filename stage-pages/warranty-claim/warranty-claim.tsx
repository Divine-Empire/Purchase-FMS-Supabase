"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  Loader2,
  Search,
  ShieldAlert,
  ClipboardList,
  History,
  AlertCircle,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { parseSheetDate, formatDateTimeDash, cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import WarrantyClaimPending from "./warranty-claim-pending";
import WarrantyClaimHistory from "./warranty-claim-history";

const PENDING_COLUMNS = [
  { key: "indentNo", label: "Indent No." },
  { key: "liftNo", label: "Unit Tracking No." },
  { key: "vendorName", label: "Vendor Name" },
  { key: "itemName", label: "Item Name" },
  { key: "invoiceDate", label: "Invoice Date" },
  { key: "serialNo", label: "Serial No." },
  { key: "warrantyEnd", label: "Warranty End" },
] as const;

const CLOSURE_PENDING_COLUMNS = [
  { key: "indentNo", label: "Indent No." },
  { key: "planned", label: "Planned" },
  { key: "liftNo", label: "Unit Tracking No." },
  { key: "serialNo", label: "Serial No." },
  { key: "invoiceNo", label: "Invoice No." },
  { key: "issueDescription", label: "Issue Description" },
  { key: "claimType", label: "Claim Type" },
  { key: "status", label: "Status" },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNo", label: "Indent No." },
  { key: "planned", label: "Planned" },
  { key: "actual", label: "Actual" },
  { key: "delay", label: "Delay" },
  { key: "liftNo", label: "Unit Tracking No." },
  { key: "vendorName", label: "Vendor Name" },
  { key: "itemName", label: "Item Name" },
  { key: "invoiceDate", label: "Invoice Date" },
  { key: "serialNo", label: "Serial No." },
  { key: "warrantyEnd", label: "Warranty End" },
] as const;

type WarrantyTab = "pending" | "closurePending" | "history";

export default function WarrantyClaim() {
  const { role, records: recordsAccess } = useAuth();
  const [activeTab, setActiveTab] = useState<WarrantyTab>("pending");

  const [pendingRows, setPendingRows] = useState<any[]>([]);
  const [closureRows, setClosureRows] = useState<any[]>([]);
  const [historyRows, setHistoryRows] = useState<any[]>([]);

  const [pendingCount, setPendingCount] = useState(0);
  const [closureCount, setClosureCount] = useState(0);
  const [historyCount, setHistoryCount] = useState(0);

  const [pages, setPages] = useState<Record<WarrantyTab, number>>({
    pending: 1,
    closurePending: 1,
    history: 1,
  });
  const [pageSizes, setPageSizes] = useState<Record<WarrantyTab, number>>({
    pending: 25,
    closurePending: 25,
    history: 25,
  });
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [isLoading, setIsLoading] = useState(false);

  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearch = useDebounce(searchTerm, 400);
  const [indentFilter, setIndentFilter] = useState<"no_filter" | "increasing" | "decreasing">("no_filter");
  const [showExpiringOnly, setShowExpiringOnly] = useState(false);
  const warehouseOptions = useWarehouseOptions();
  const [locationFilter, setLocationFilter] = useState("All");
  const [filterDialogOpen, setFilterDialogOpen] = useState(false);
  const activeFilterCount = (indentFilter !== "no_filter" ? 1 : 0) + (locationFilter !== "All" ? 1 : 0);

  const pendingCols = useColumnVisibility("pfms_warranty_claim_cols_pending", PENDING_COLUMNS);
  const closureCols = useColumnVisibility("pfms_warranty_claim_cols_closure", CLOSURE_PENDING_COLUMNS);
  const historyCols = useColumnVisibility("pfms_warranty_claim_cols_history", HISTORY_COLUMNS);
  const activeColPanel =
    activeTab === "pending" ? pendingCols : activeTab === "closurePending" ? closureCols : historyCols;
  const activeColDefs =
    activeTab === "pending"
      ? PENDING_COLUMNS
      : activeTab === "closurePending"
        ? CLOSURE_PENDING_COLUMNS
        : HISTORY_COLUMNS;

  const visiblePendingCols = useMemo(
    () => PENDING_COLUMNS.filter((c) => pendingCols.visible[c.key] !== false),
    [pendingCols.visible]
  );
  const visibleClosureCols = useMemo(
    () => CLOSURE_PENDING_COLUMNS.filter((c) => closureCols.visible[c.key] !== false),
    [closureCols.visible]
  );
  const visibleHistoryCols = useMemo(
    () => HISTORY_COLUMNS.filter((c) => historyCols.visible[c.key] !== false),
    [historyCols.visible]
  );

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isClosureModalOpen, setIsClosureModalOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<any>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [formData, setFormData] = useState({
    by: "",
    invoiceNo: "",
    invoiceCopy: null as File | null,
    issueDescription: "",
    photosVideos: null as File | null,
    claimType: "",
  });

  const [closureFormData, setClosureFormData] = useState({
    status: "Pending",
    closureDate: "",
    remarks: "",
  });

  const sortDir = indentFilter === "decreasing" ? "desc" : "asc";

  useEffect(() => {
    setPages({ pending: 1, closurePending: 1, history: 1 });
  }, [debouncedSearch, showExpiringOnly, sortDir, locationFilter]);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);

    const qs = new URLSearchParams({
      tab: activeTab,
      page: String(pages[activeTab]),
      pageSize: String(pageSizes[activeTab]),
      sort: sortDir,
      location: locationFilter,
    });
    if (debouncedSearch) qs.set("search", debouncedSearch);
    if (showExpiringOnly) qs.set("expiringOnly", "true");
    if (role) qs.set("role", role);
    if (recordsAccess) qs.set("records", recordsAccess);

    fetch(`/api/warranty-claim?${qs.toString()}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) {
          toast.error(json.error || "Failed to load warranty claims");
          return;
        }
        if (activeTab === "pending") setPendingRows(json.data || []);
        else if (activeTab === "closurePending") setClosureRows(json.data || []);
        else setHistoryRows(json.data || []);

        setPendingCount(json.pendingCount || 0);
        setClosureCount(json.closurePendingCount || 0);
        setHistoryCount(json.historyCount || 0);
      })
      .catch((e) => {
        if (e.name !== "AbortError") {
          console.error("Warranty claim fetch error:", e);
          toast.error("Failed to load warranty claims");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });

    return () => controller.abort();
  }, [
    activeTab,
    pages,
    pageSizes,
    debouncedSearch,
    showExpiringOnly,
    sortDir,
    locationFilter,
    role,
    recordsAccess,
    refreshNonce,
  ]);

  const refreshData = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  const uploadFile = useCallback(async (file: File) => {
    const formDataUpload = new FormData();
    formDataUpload.append("file", file);
    const upRes = await fetch("/api/upload-supabase", { method: "POST", body: formDataUpload });
    const upJson = await upRes.json();
    if (upJson.success) return upJson.fileUrl || upJson.url;
    throw new Error("Upload failed: " + (upJson.error || "Unknown error"));
  }, []);

  const handleClaimSubmit = useCallback(async () => {
    if (!selectedRecord) return;

    setIsSubmitting(true);
    const toastId = toast.loading("Processing submission...");

    try {
      let invoiceCopyUrl = "";
      let photosVideosUrl = "";

      if (formData.by === "Client") {
        const uploadPromises: Promise<any>[] = [];
        if (formData.invoiceCopy) {
          uploadPromises.push(uploadFile(formData.invoiceCopy).then((url) => { invoiceCopyUrl = url; }));
        }
        if (formData.photosVideos) {
          uploadPromises.push(uploadFile(formData.photosVideos).then((url) => { photosVideosUrl = url; }));
        }
        if (uploadPromises.length > 0) {
          toast.loading("Uploading files...", { id: toastId });
          await Promise.all(uploadPromises);
        }
      }

      const res = await fetch("/api/warranty-claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "fileClaim",
          serialNo: selectedRecord.data.serialNo,
          invoiceNo: formData.invoiceNo || null,
          invoiceCopy: formData.by === "Client" ? invoiceCopyUrl : null,
          issueDescription: formData.issueDescription,
          photoVideo: formData.by === "Client" ? photosVideosUrl : null,
          claimType: formData.claimType,
          claimedBy: formData.by || null,
        }),
      });

      const result = await res.json();
      if (!res.ok || !result.success) {
        throw new Error(result.error || `Request failed with status ${res.status}`);
      }

      invalidateSidebarCounts();
      setIsModalOpen(false);
      toast.success("Claim submitted successfully!", { id: toastId, duration: 2000 });
      refreshData();
    } catch (e: any) {
      console.error("Submit error:", e);
      toast.error(e.message || "Failed to submit claim", { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  }, [selectedRecord, formData, refreshData, uploadFile]);

  const handleClosureSubmit = useCallback(async () => {
    if (!selectedRecord) return;

    setIsSubmitting(true);
    const toastId = toast.loading("Processing closure...");
    try {
      const res = await fetch("/api/warranty-claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "closeClaim",
          claimId: selectedRecord.id,
          closureDate: closureFormData.closureDate,
          remarks: closureFormData.remarks || "",
        }),
      });

      const result = await res.json();
      if (!res.ok || !result.success) {
        throw new Error(result.error || `Request failed with status ${res.status}`);
      }

      invalidateSidebarCounts();
      setIsClosureModalOpen(false);
      toast.success("Closure updated successfully!", { id: toastId, duration: 2000 });
      refreshData();
    } catch (e: any) {
      console.error("Closure update error:", e);
      toast.error(e.message || "Failed to update closure", { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  }, [selectedRecord, closureFormData, refreshData]);

  const renderCell = useCallback((data: any, key: string) => {
    const val = data?.[key];

    if (key === "invoiceCopy" || key === "poCopy" || key === "photoVideo") {
      if (!val || String(val).trim() === "" || val === "-") return "-";
      return (
        <a
          href={String(val)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sidebar-primary hover:underline inline-flex items-center gap-1 font-medium"
        >
          View
        </a>
      );
    }

    if (key === "delay") {
      const pDate = parseSheetDate(data?.planned || data?.plannedDate);
      const aDate = parseSheetDate(data?.actual || data?.actualDate);
      if (!pDate || !aDate) return "-";
      const diffMs = aDate.getTime() - pDate.getTime();
      if (diffMs <= 0) return <span className="text-emerald-700 font-semibold">0</span>;
      const diffHours = diffMs / (1000 * 60 * 60);
      const days = Math.floor(diffHours / 24);
      const hours = Math.floor(diffHours % 24);
      let str = "";
      if (days > 0) str = hours > 0 ? `${days}d ${hours}h` : `${days} day${days > 1 ? "s" : ""}`;
      else if (hours > 0) str = `${hours} hr${hours > 1 ? "s" : ""}`;
      else str = `${Math.floor(diffMs / (1000 * 60))} mins`;
      return <span className="text-amber-700 font-bold">{str}</span>;
    }

    if (
      key === "invoiceDate" ||
      key === "planned" ||
      key === "actual" ||
      key === "warrantyEnd" ||
      key === "closureDate"
    ) {
      return formatDateTimeDash(val);
    }

    if (!val || String(val).trim() === "" || val === "-") return "-";
    return String(val);
  }, []);

  const onAction = useCallback((r: any) => {
    setSelectedRecord(r);
    setFormData({
      by: "",
      invoiceNo: r.data.invoiceNo || "",
      invoiceCopy: null,
      issueDescription: "",
      photosVideos: null,
      claimType: "",
    });
    setIsModalOpen(true);
  }, []);

  const onClosureAction = useCallback((r: any) => {
    setSelectedRecord(r);
    setClosureFormData({
      status: r.data.status || "Pending",
      closureDate: r.data.closureDate || "",
      remarks: r.data.remarks || "",
    });
    setIsClosureModalOpen(true);
  }, []);

  return (
    <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as WarrantyTab)}
        className="w-full flex-1 flex flex-col min-h-0 gap-2"
      >
        <div className="shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <TabsList className="bg-muted p-1 rounded-xl h-auto inline-flex items-center gap-1 border border-border max-w-full overflow-x-auto shadow-2xs">
              <TabsTrigger
                value="pending"
                className="text-xs sm:text-sm py-1.5 px-2.5 sm:px-3.5 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-sm inline-flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer text-foreground"
              >
                <ClipboardList className="w-4 h-4 opacity-80 shrink-0" />
                <span className="font-bold">Pending</span>
                <Badge
                  variant="secondary"
                  className={cn(
                    "px-2 py-0.5 font-extrabold rounded-full text-[11px] min-w-[22px] text-center border-none",
                    activeTab === "pending" ? "bg-white text-red-600" : "bg-red-100 text-red-700"
                  )}
                >
                  {pendingCount}
                </Badge>
              </TabsTrigger>
              <TabsTrigger
                value="closurePending"
                className="text-xs sm:text-sm py-1.5 px-2.5 sm:px-3.5 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-sm inline-flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer text-foreground"
              >
                <AlertCircle className="w-4 h-4 opacity-80 shrink-0" />
                <span className="font-bold">Closure Pending</span>
                <Badge
                  variant="secondary"
                  className={cn(
                    "px-2 py-0.5 font-extrabold rounded-full text-[11px] min-w-[22px] text-center border-none",
                    activeTab === "closurePending" ? "bg-white text-amber-600" : "bg-amber-100 text-amber-700"
                  )}
                >
                  {closureCount}
                </Badge>
              </TabsTrigger>
              <TabsTrigger
                value="history"
                className="text-xs sm:text-sm py-1.5 px-2.5 sm:px-3.5 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-sm inline-flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer text-foreground"
              >
                <History className="w-4 h-4 opacity-80 shrink-0" />
                <span className="font-bold">History</span>
                <Badge
                  variant="secondary"
                  className={cn(
                    "px-2 py-0.5 font-bold rounded-full text-[11px] min-w-[22px] text-center border-none",
                    activeTab === "history" ? "bg-white text-emerald-600" : "bg-green-100 text-green-800"
                  )}
                >
                  {historyCount}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <div className="relative w-full sm:flex-1 sm:min-w-[180px] sm:max-w-xs">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search Indent, Item, Vendor, Serial..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-9 pl-9 bg-card border-input focus:ring-ring focus:border-ring"
              />
            </div>

            <Button
              type="button"
              variant={showExpiringOnly ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setShowExpiringOnly((v) => !v);
                if (activeTab !== "pending") setActiveTab("pending");
              }}
              className={cn(
                "h-9 px-3 shrink-0 inline-flex items-center gap-1.5 font-medium",
                showExpiringOnly
                  ? "bg-red-600 hover:bg-red-700 text-white border-red-600"
                  : "bg-card border-input text-foreground hover:bg-red-50 hover:text-red-600 hover:border-red-200"
              )}
            >
              <ShieldAlert className={cn("w-4 h-4", showExpiringOnly && "animate-pulse")} />
              <span>Recent Expiring</span>
            </Button>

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
              options={activeColDefs}
              visible={activeColPanel.visible}
              onToggle={activeColPanel.toggle}
              onSelectAll={activeColPanel.showAll}
              onHideAll={() => activeColPanel.hideAll()}
            />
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
            <WarrantyClaimPending
              rows={pendingRows}
              mode="pending"
              visibleColumns={visiblePendingCols}
              renderCell={renderCell}
              onAction={onAction}
              fillHeight
              page={pages.pending}
              pageSize={pageSizes.pending}
              totalCount={pendingCount}
              onPageChange={(p) => setPages((prev) => ({ ...prev, pending: p }))}
              onPageSizeChange={(s) => {
                setPageSizes((prev) => ({ ...prev, pending: s }));
                setPages((prev) => ({ ...prev, pending: 1 }));
              }}
              loading={isLoading && activeTab === "pending"}
            />
          </TabsContent>

          <TabsContent value="closurePending" className="mt-0 outline-none h-full">
            <WarrantyClaimPending
              rows={closureRows}
              mode="closurePending"
              visibleColumns={visibleClosureCols}
              renderCell={renderCell}
              onAction={onClosureAction}
              fillHeight
              page={pages.closurePending}
              pageSize={pageSizes.closurePending}
              totalCount={closureCount}
              onPageChange={(p) => setPages((prev) => ({ ...prev, closurePending: p }))}
              onPageSizeChange={(s) => {
                setPageSizes((prev) => ({ ...prev, closurePending: s }));
                setPages((prev) => ({ ...prev, closurePending: 1 }));
              }}
              loading={isLoading && activeTab === "closurePending"}
            />
          </TabsContent>

          <TabsContent value="history" className="mt-0 outline-none h-full">
            <WarrantyClaimHistory
              history={historyRows}
              visibleColumns={visibleHistoryCols}
              renderCell={renderCell}
              fillHeight
              page={pages.history}
              pageSize={pageSizes.history}
              totalCount={historyCount}
              onPageChange={(p) => setPages((prev) => ({ ...prev, history: p }))}
              onPageSizeChange={(s) => {
                setPageSizes((prev) => ({ ...prev, history: s }));
                setPages((prev) => ({ ...prev, history: 1 }));
              }}
              loading={isLoading && activeTab === "history"}
            />
          </TabsContent>
        </div>
      </Tabs>

      {/* Claim Form Modal */}
      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-md max-h-[92vh] p-0 overflow-hidden border border-border shadow-2xl rounded-xl flex flex-col bg-card">
          <DialogHeader className="p-4 bg-muted/40 border-b border-border shrink-0">
            <DialogTitle className="text-lg font-bold flex items-center gap-2 text-foreground">
              <ShieldAlert className="w-5 h-5 text-sidebar-primary" />
              Warranty Claim Form
            </DialogTitle>
          </DialogHeader>
          <div className="p-4 sm:p-5 overflow-y-auto flex-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2 space-y-1.5">
                <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">By *</label>
                <select
                  className="flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                  value={formData.by}
                  onChange={(e) => setFormData((prev) => ({ ...prev, by: e.target.value }))}
                >
                  <option value="" disabled>Select...</option>
                  <option value="Client">Client</option>
                  <option value="Company">Company</option>
                </select>
              </div>

              {formData.by !== "" && (
                <>
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">Claim Type *</label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                      value={formData.claimType}
                      onChange={(e) => setFormData((prev) => ({ ...prev, claimType: e.target.value }))}
                    >
                      <option value="" disabled>Select...</option>
                      <option value="Repair">Repair</option>
                      <option value="Replacement">Replacement</option>
                      <option value="Service issue">Service issue</option>
                      <option value="Part failure">Part failure</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">Invoice *</label>
                    <Input
                      value={formData.invoiceNo}
                      onChange={(e) => setFormData((prev) => ({ ...prev, invoiceNo: e.target.value }))}
                      placeholder="Invoice No."
                      className="h-9 bg-card border-input text-sm"
                    />
                  </div>

                  <div className="sm:col-span-2 space-y-1.5">
                    <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">Issue Description *</label>
                    <Input
                      value={formData.issueDescription}
                      onChange={(e) => setFormData((prev) => ({ ...prev, issueDescription: e.target.value }))}
                      placeholder="What's the issue?"
                      className="h-9 bg-card border-input text-sm"
                    />
                  </div>

                  {formData.by === "Client" && (
                    <>
                      <div className="space-y-1.5">
                        <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">Invoice Copy</label>
                        {formData.invoiceCopy ? (
                          <div className="flex items-center justify-between px-3 border border-border rounded-md bg-card h-9">
                            <span className="text-[11px] truncate mr-1 font-medium" title={formData.invoiceCopy.name}>
                              {formData.invoiceCopy.name}
                            </span>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setFormData((prev) => ({ ...prev, invoiceCopy: null }))}
                              className="h-4 w-4 p-0 text-red-500 hover:text-red-700 rounded-full shrink-0"
                            >
                              ✕
                            </Button>
                          </div>
                        ) : (
                          <Input
                            type="file"
                            accept="image/*,.pdf"
                            onChange={(e) => {
                              const file = e.target.files?.[0] || null;
                              setFormData((prev) => ({ ...prev, invoiceCopy: file }));
                            }}
                            className="h-9 text-[11px] cursor-pointer bg-card border-input"
                          />
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">Photo/Video (Optional)</label>
                        {formData.photosVideos ? (
                          <div className="flex items-center justify-between px-3 border border-border rounded-md bg-card h-9">
                            <span className="text-[11px] truncate mr-1 font-medium" title={formData.photosVideos.name}>
                              {formData.photosVideos.name}
                            </span>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setFormData((prev) => ({ ...prev, photosVideos: null }))}
                              className="h-4 w-4 p-0 text-red-500 hover:text-red-700 rounded-full shrink-0"
                            >
                              ✕
                            </Button>
                          </div>
                        ) : (
                          <Input
                            type="file"
                            accept="image/*,video/*"
                            onChange={(e) => {
                              const file = e.target.files?.[0] || null;
                              setFormData((prev) => ({ ...prev, photosVideos: file }));
                            }}
                            className="h-9 text-[11px] cursor-pointer bg-card border-input"
                          />
                        )}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
          <DialogFooter className="p-4 bg-muted/40 border-t border-border flex gap-3 shrink-0">
            <Button variant="outline" onClick={() => setIsModalOpen(false)} disabled={isSubmitting} className="h-9 text-xs font-medium flex-1">
              Cancel
            </Button>
            <Button
              onClick={handleClaimSubmit}
              disabled={isSubmitting || !formData.by || !formData.claimType || !formData.invoiceNo || !formData.issueDescription}
              className="bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-bold h-9 text-xs flex-1"
            >
              {isSubmitting ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Submitting...</>
              ) : (
                "Submit Claim"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Closure Modal */}
      <Dialog open={isClosureModalOpen} onOpenChange={setIsClosureModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-md max-h-[92vh] p-0 overflow-hidden border border-border shadow-2xl rounded-xl flex flex-col bg-card">
          <DialogHeader className="p-4 bg-muted/40 border-b border-border shrink-0">
            <DialogTitle className="text-lg font-bold flex items-center gap-2 text-foreground">
              <ShieldAlert className="w-5 h-5 text-sidebar-primary" />
              Process Closure
            </DialogTitle>
          </DialogHeader>
          <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
            <div className="p-3 bg-sidebar-primary/10 rounded-lg border border-border flex flex-col gap-1.5">
              <div className="flex justify-between items-center text-[10px] text-sidebar-primary font-bold uppercase tracking-wider">
                <span>Indent No</span>
                <span>Serial No</span>
              </div>
              <div className="flex justify-between items-center text-sm font-semibold text-foreground">
                <span>{selectedRecord?.data.indentNo || "-"}</span>
                <span>{selectedRecord?.data.serialNo || "-"}</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">Status *</label>
              <select
                className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                value={closureFormData.status}
                onChange={(e) => setClosureFormData((prev) => ({ ...prev, status: e.target.value }))}
              >
                <option value="Pending">Pending</option>
                <option value="Closure">Closure</option>
              </select>
            </div>

            {closureFormData.status === "Closure" && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">Closure Date *</label>
                <Input
                  type="date"
                  value={closureFormData.closureDate}
                  onChange={(e) => setClosureFormData((prev) => ({ ...prev, closureDate: e.target.value }))}
                  className="h-10 bg-card border-input text-sm"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-tight">Remarks</label>
              <Input
                value={closureFormData.remarks}
                onChange={(e) => setClosureFormData((prev) => ({ ...prev, remarks: e.target.value }))}
                placeholder="Enter closure remarks..."
                className="h-10 bg-card border-input text-sm"
              />
            </div>
          </div>
          <DialogFooter className="p-4 bg-muted/40 border-t border-border flex gap-3 shrink-0">
            <Button variant="outline" onClick={() => setIsClosureModalOpen(false)} disabled={isSubmitting} className="h-10 text-xs font-medium flex-1">
              Cancel
            </Button>
            <Button
              onClick={handleClosureSubmit}
              disabled={isSubmitting || (closureFormData.status === "Closure" && !closureFormData.closureDate)}
              className="bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-bold h-10 text-xs flex-1"
            >
              {isSubmitting ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Updating...</>
              ) : (
                "Update Status"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
