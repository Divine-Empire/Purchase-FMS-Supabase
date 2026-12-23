"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { toast } from "sonner";
import { Loader2, FileText, Search, RefreshCw, ClipboardList, History, Upload, X } from "lucide-react";
import { parseSheetDate, cn, formatDateTimeDash } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { ColumnSelector } from "@/components/column-selector";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { useDebounce } from "@/hooks/use-debounce";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import ReturnApprovalPending from "./return-approval-pending";
import ReturnApprovalHistory from "./return-approval-history";

const PENDING_COLUMNS = [
  { key: "indentNumber", label: "Indent No." },
  { key: "plannedDate", label: "Planned" },
  { key: "liftNo", label: "Unit Tracking No." },
  { key: "itemName", label: "Item" },
  { key: "warehouse", label: "Warehouse" },
  { key: "vendorName", label: "Vendor" },
  { key: "invoiceNumber", label: "Invoice No." },
  { key: "returnQty", label: "Return Qty" },
  { key: "returnStatus", label: "Status" },
  { key: "returnReason", label: "Reason" },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNumber", label: "Indent No." },
  { key: "plannedDate", label: "Planned" },
  { key: "actualDate", label: "Actual" },
  { key: "delay", label: "Delay" },
  { key: "liftNo", label: "Unit Tracking No." },
  { key: "itemName", label: "Item" },
  { key: "warehouse", label: "Warehouse" },
  { key: "vendorName", label: "Vendor" },
  { key: "invoiceNumber", label: "Invoice No." },
  { key: "returnQty", label: "Return Qty" },
  { key: "returnStatus", label: "Status" },
  { key: "dnNumber", label: "DN Number" },
  { key: "returnImage", label: "Image" },
  { key: "remarks", label: "Remarks" },
] as const;

const DATE_FIELDS = new Set(["plannedDate", "actualDate"]);

function safeValue(record: any, key: string): React.ReactNode {
  const data = record?.data;
  if (!data) return "-";

  if (key === "returnImage") {
    if (!data.returnImage) return "-";
    return (
      <a href={data.returnImage} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
        <FileText className="w-3.5 h-3.5" />
        View
      </a>
    );
  }

  if (key === "delay") {
    const pDate = parseSheetDate(data.plannedDate);
    const aDate = parseSheetDate(data.actualDate);
    if (!pDate || !aDate) return "-";
    const diffMs = aDate.getTime() - pDate.getTime();
    if (diffMs <= 0) return <span className="text-emerald-700 font-semibold">0</span>;
    const diffHours = diffMs / (1000 * 60 * 60);
    const days = Math.floor(diffHours / 24);
    const hours = Math.floor(diffHours % 24);
    let str: string;
    if (days > 0) str = hours > 0 ? `${days}d ${hours}h` : `${days} day${days > 1 ? "s" : ""}`;
    else if (hours > 0) str = `${hours} hr${hours > 1 ? "s" : ""}`;
    else str = `${Math.floor(diffMs / (1000 * 60))} mins`;
    return <span className="text-amber-700 font-bold">{str}</span>;
  }

  const val = data[key];
  if (val === undefined || val === null || String(val).trim() === "") return "-";
  if (DATE_FIELDS.has(key)) return formatDateTimeDash(val);
  if (key === "returnStatus") {
    return <span className="px-2 py-1 rounded bg-muted text-[10px] font-bold uppercase tracking-wider">{String(val)}</span>;
  }
  return String(val);
}

// Local calendar date (en-CA = YYYY-MM-DD); toISOString would give the UTC date before 05:30 IST.
const today = () => new Date().toLocaleDateString("en-CA");
const emptyForm = () => ({ approvalDate: today(), dnNumber: "", returnImage: null as File | null, remarks: "" });

const uploadFile = async (file: File) => {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch("/api/upload-supabase", { method: "POST", body });
  const json = await res.json();
  if (!json.success || !json.url) throw new Error("Upload failed: " + (json.error || "Unknown error"));
  return json.url as string;
};

export default function ReturnApproval() {
  const { role, records: recordsAccess } = useAuth();
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");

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

  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearch = useDebounce(searchTerm, 400);
  const warehouseOptions = useWarehouseOptions();
  const [locationFilter, setLocationFilter] = useState("All");

  const pendingColumnPanel = useColumnVisibility("pfms_return_approval_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_return_approval_cols_history", HISTORY_COLUMNS);
  const columnPanel = activeTab === "pending" ? pendingColumnPanel : historyColumnPanel;
  const visiblePendingColumns = useMemo(
    () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
    [pendingColumnPanel.visible]
  );
  const visibleHistoryColumns = useMemo(
    () => HISTORY_COLUMNS.filter((c) => historyColumnPanel.visible[c.key] !== false),
    [historyColumnPanel.visible]
  );

  // Map keeps selected rows across page changes and filters.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedMap, setSelectedMap] = useState<Map<string, any>>(new Map());

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [formData, setFormData] = useState(emptyForm);

  useEffect(() => {
    setPendingPage(1);
    setHistoryPage(1);
  }, [debouncedSearch, locationFilter]);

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
      role: role || "",
      records: recordsAccess || "",
    });
    fetch(`/api/return-approval?${qs}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) {
          toast.error(json.error || "Failed to load return approvals");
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
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, pendingPage, historyPage, pendingPageSize, historyPageSize, debouncedSearch, locationFilter, role, recordsAccess, refreshNonce]);

  const toggleRecord = useCallback((record: any) => {
    setSelectedIds((prev) => (prev.includes(record.id) ? prev.filter((id) => id !== record.id) : [...prev, record.id]));
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (next.has(record.id)) next.delete(record.id);
      else next.set(record.id, record);
      return next;
    });
  }, []);

  const toggleAllPage = useCallback(() => {
    const allSelected = pendingRows.length > 0 && pendingRows.every((r) => selectedIds.includes(r.id));
    if (allSelected) {
      const drop = new Set(pendingRows.map((r) => r.id));
      setSelectedIds((prev) => prev.filter((id) => !drop.has(id)));
      setSelectedMap((prev) => {
        const next = new Map(prev);
        drop.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pendingRows.map((r) => r.id)])));
      setSelectedMap((prev) => {
        const next = new Map(prev);
        pendingRows.forEach((r) => next.set(r.id, r));
        return next;
      });
    }
  }, [pendingRows, selectedIds]);

  // The invoice check covers the whole selection (all pages/filters), not just the visible rows.
  const openModal = (records: any[]) => {
    if (records.length === 0) return;
    const firstInvoice = records[0].data.invoiceNumber;
    setBulkError(
      records.every((r) => r.data.invoiceNumber === firstInvoice)
        ? null
        : "Selected items have different Invoice Numbers. Cannot approve together."
    );
    setFormData(emptyForm());
    setIsModalOpen(true);
  };

  const selectedRecords = selectedIds.map((id) => selectedMap.get(id)).filter(Boolean);
  const handleOpenModal = () => openModal(selectedRecords);

  // Row "Process" replaces the selection with just that row.
  const handleRowProcess = (record: any) => {
    setSelectedIds([record.id]);
    setSelectedMap(new Map([[record.id, record]]));
    openModal([record]);
  };

  const canSubmit = selectedIds.length > 0 && !!formData.dnNumber.trim() && !!formData.returnImage && !!formData.approvalDate && !bulkError;

  const handleSubmit = async () => {
    if (!canSubmit || !formData.returnImage) return;

    setIsSubmitting(true);
    const toastId = toast.loading(`Approving ${selectedIds.length} return(s)...`);
    try {
      const imageUrl = await uploadFile(formData.returnImage);
      const res = await fetch("/api/return-approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          returnIds: selectedIds,
          dnNumber: formData.dnNumber.trim(),
          remarks: formData.remarks.trim(),
          returnImage: imageUrl,
          approvalDate: formData.approvalDate,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Request failed with status ${res.status}`);
      }

      invalidateSidebarCounts();
      toast.success(`${selectedIds.length} return(s) approved!`, { id: toastId });
      setIsModalOpen(false);
      setSelectedIds([]);
      setSelectedMap(new Map());
      setRefreshNonce((n) => n + 1);
    } catch (e: any) {
      console.error(e);
      toast.error(e.message || "Failed to submit", { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "pending" | "history")}
        className="w-full flex-1 flex flex-col min-h-0 gap-2"
      >
        <div className="shrink-0 flex flex-wrap items-center gap-2">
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
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search Indent, Unit No., Item, Vendor, Invoice, DN..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="h-9 pl-9 bg-card border-input focus:ring-ring focus:border-ring"
            />
          </div>

          <Select value={locationFilter} onValueChange={setLocationFilter}>
            <SelectTrigger className="h-9 w-[170px] bg-card border-input" aria-label="Location">
              <SelectValue placeholder="All Locations" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="All">All Locations</SelectItem>
              {warehouseOptions.map((loc) => (
                <SelectItem key={loc} value={loc}>{loc}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <ColumnSelector
            options={activeTab === "pending" ? PENDING_COLUMNS : HISTORY_COLUMNS}
            visible={columnPanel.visible}
            onToggle={columnPanel.toggle}
            onSelectAll={columnPanel.showAll}
            onHideAll={() => columnPanel.hideAll()}
          />

          <Button
            variant="outline"
            size="icon"
            onClick={() => setRefreshNonce((n) => n + 1)}
            disabled={isLoading}
            className="h-9 w-9 border-input bg-card"
            aria-label="Refresh"
          >
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          </Button>

          {activeTab === "pending" && selectedIds.length > 0 && (
            <Button
              onClick={handleOpenModal}
              size="sm"
              className="h-9 px-3 sm:ml-auto bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-medium"
            >
              Approve Returns ({selectedIds.length})
            </Button>
          )}
        </div>

        <TabsContent value="pending" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
          <ReturnApprovalPending
            pending={pendingRows}
            selectedIds={selectedIds}
            onToggleRecord={toggleRecord}
            onToggleAll={toggleAllPage}
            onRowProcess={handleRowProcess}
            columns={visiblePendingColumns}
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
          <ReturnApprovalHistory
            completed={historyRows}
            columns={visibleHistoryColumns}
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

      <Dialog open={isModalOpen} onOpenChange={(o) => !isSubmitting && setIsModalOpen(o)}>
        <DialogContent className="w-[95vw] sm:max-w-2xl max-h-[92vh] flex flex-col p-4 sm:p-6">
          <DialogHeader className="shrink-0">
            <DialogTitle>Return Approval ({selectedIds.length} Selected)</DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto grid gap-4 py-2">
            {bulkError && (
              <div className="bg-red-50 text-red-600 p-3 rounded-md text-sm border border-red-200">{bulkError}</div>
            )}

            <div className="rounded-lg border border-border overflow-x-auto max-h-48 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted text-muted-foreground sticky top-0">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Unit Tracking No.</th>
                    <th className="px-3 py-2 text-left font-semibold">Item</th>
                    <th className="px-3 py-2 text-left font-semibold">Invoice No.</th>
                    <th className="px-3 py-2 text-right font-semibold">Return Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedRecords.map((rec) => (
                    <tr key={rec.id} className="border-t border-border">
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{rec.data.liftNo || "-"}</td>
                      <td className="px-3 py-2">{rec.data.itemName || "-"}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{rec.data.invoiceNumber || "-"}</td>
                      <td className="px-3 py-2 text-right">{rec.data.returnQty ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="ra-date">Approval Date *</Label>
                <Input
                  id="ra-date"
                  type="date"
                  value={formData.approvalDate}
                  onChange={(e) => setFormData({ ...formData, approvalDate: e.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ra-dn">Debit Note / DN No. *</Label>
                <Input
                  id="ra-dn"
                  placeholder="Enter DN Number"
                  value={formData.dnNumber}
                  onChange={(e) => setFormData({ ...formData, dnNumber: e.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ra-image">Image *</Label>
                <div className="flex items-center gap-2">
                  <input
                    id="ra-image"
                    type="file"
                    accept="image/*,.pdf"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) setFormData((prev) => ({ ...prev, returnImage: file }));
                      e.target.value = "";
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1 min-w-0 justify-center gap-2 border-dashed"
                    onClick={() => document.getElementById("ra-image")?.click()}
                  >
                    {formData.returnImage ? (
                      <>
                        <FileText className="w-4 h-4 shrink-0 text-emerald-600" />
                        <span className="truncate">{formData.returnImage.name}</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4 shrink-0 text-muted-foreground" />
                        <span className="text-muted-foreground">Upload</span>
                      </>
                    )}
                  </Button>
                  {formData.returnImage && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="shrink-0"
                      aria-label="Remove image"
                      onClick={() => setFormData((prev) => ({ ...prev, returnImage: null }))}
                    >
                      <X className="w-4 h-4 text-red-500" />
                    </Button>
                  )}
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ra-remarks">Remarks</Label>
                <Input
                  id="ra-remarks"
                  placeholder="Enter remarks..."
                  value={formData.remarks}
                  onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                />
              </div>
            </div>
          </div>

          <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)} disabled={isSubmitting} className="w-full sm:w-auto">
              Cancel
            </Button>
            <Button type="button" onClick={handleSubmit} disabled={!canSubmit || isSubmitting} className="w-full sm:w-auto">
              {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Submit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
