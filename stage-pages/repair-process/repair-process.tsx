"use client";

import React, { useState, useEffect, useMemo } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { FileText, Loader2, Search, Wrench, RefreshCw, ClipboardList, History } from "lucide-react";
import { toast } from "sonner";
import { cn, formatDateTimeDash } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { ColumnSelector } from "@/components/column-selector";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { useDebounce } from "@/hooks/use-debounce";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import RepairProcessPending from "./repair-process-pending";
import RepairProcessHistory from "./repair-process-history";

const PENDING_COLUMNS = [
  { key: "indentNumber", label: "Indent No." },
  { key: "liftNo", label: "Unit Tracking No." },
  { key: "itemName", label: "Item" },
  { key: "partName", label: "Part Name" },
  { key: "totalRepairQty", label: "Total Repair Qty" },
  { key: "repairedQty", label: "Repaired So Far" },
  { key: "failedQty", label: "Failed So Far" },
  { key: "pendingQty", label: "Pending Qty" },
  { key: "vendorName", label: "Vendor" },
  { key: "invoiceNumber", label: "Invoice No" },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNumber", label: "Indent No." },
  { key: "liftNo", label: "Unit Tracking No." },
  { key: "itemName", label: "Item" },
  { key: "partName", label: "Part Name" },
  { key: "repairDate", label: "Repair Date" },
  { key: "repairBy", label: "Repaired By" },
  { key: "repairedQty", label: "Repaired Qty" },
  { key: "failedQty", label: "Unrepairable Qty" },
  { key: "images", label: "Photos" },
  { key: "remarks", label: "Remarks" },
] as const;

function safeValue(record: any, key: string): React.ReactNode {
  const data = record?.data;
  if (!data) return "-";

  if (key === "images") {
    const urls: string[] = (data.images || []).filter(Boolean);
    if (urls.length === 0) return "-";
    return (
      <span className="inline-flex items-center gap-2">
        {urls.map((url, i) => (
          <a key={url + i} href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
            <FileText className="w-3.5 h-3.5" />
            {urls.length > 1 ? `Photo ${i + 1}` : "View"}
          </a>
        ))}
      </span>
    );
  }

  const val = data[key];
  if (val === undefined || val === null || String(val).trim() === "") return "-";
  if (key === "repairDate") return formatDateTimeDash(val);
  return String(val);
}

// Engineers list (~0.5 kB section shared with Material Testing), lazy on modal open, module-cached.
let cachedEngineers: string[] | null = null;
let engineersInFlight: Promise<string[]> | null = null;

function loadEngineers(): Promise<string[]> {
  if (cachedEngineers) return Promise.resolve(cachedEngineers);
  if (!engineersInFlight) {
    engineersInFlight = fetch("/api/dropdowns?section=material-testing-options")
      .then((res) => res.json())
      .then((json) => {
        if (!json?.success || !json.data) throw new Error(json?.error || "Failed to load engineers");
        cachedEngineers = json.data.engineersOptions || [];
        return cachedEngineers!;
      })
      .catch((e) => {
        console.error("Failed to fetch engineers:", e);
        engineersInFlight = null;
        return [];
      });
  }
  return engineersInFlight;
}

// Local calendar date (en-CA = YYYY-MM-DD); toISOString would give the UTC date before 05:30 IST.
const today = () => new Date().toLocaleDateString("en-CA");
const EMPTY_FORM = { repairDate: "", repairBy: "", repairedQty: "", failedQty: "", remarks: "", images: [] as File[] };

export default function RepairProcess() {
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

  const pendingColumnPanel = useColumnVisibility("pfms_repair_process_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_repair_process_cols_history", HISTORY_COLUMNS);
  const columnPanel = activeTab === "pending" ? pendingColumnPanel : historyColumnPanel;
  const visiblePendingColumns = useMemo(
    () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
    [pendingColumnPanel.visible]
  );
  const visibleHistoryColumns = useMemo(
    () => HISTORY_COLUMNS.filter((c) => historyColumnPanel.visible[c.key] !== false),
    [historyColumnPanel.visible]
  );

  const [open, setOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<any>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [engineerList, setEngineerList] = useState<string[]>([]);
  const [formData, setFormData] = useState(EMPTY_FORM);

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
    fetch(`/api/repair-process?${qs}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) {
          toast.error(json.error || "Failed to load repair records");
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

  const handleOpenForm = (record: any) => {
    setSelectedRecord(record);
    setFormData({ ...EMPTY_FORM, repairDate: today() });
    setOpen(true);
    loadEngineers().then(setEngineerList);
  };

  const maxQty = Number(selectedRecord?.data?.pendingQty) || 0;
  const repaired = Number(formData.repairedQty || 0);
  const failed = Number(formData.failedQty || 0);
  const roundTotal = repaired + failed;
  const qtyOk = [repaired, failed].every((n) => Number.isInteger(n) && n >= 0);
  const isFormValid = !!formData.repairDate && qtyOk && roundTotal > 0 && roundTotal <= maxQty;

  const handleSubmit = async () => {
    if (!selectedRecord || !isFormValid) return;

    setIsSubmitting(true);
    try {
      const uploadFile = async (file: File) => {
        const fd = new FormData();
        fd.append("file", file);
        const uploadRes = await fetch("/api/upload-supabase", { method: "POST", body: fd });
        const uploadJson = await uploadRes.json();
        if (!uploadJson.success) throw new Error(uploadJson.error || "Failed to upload file");
        return uploadJson.url as string;
      };
      const imageUrls = await Promise.all(formData.images.map(uploadFile));

      const res = await fetch("/api/repair-process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          liftNo: selectedRecord.data.liftNo,
          repairDate: formData.repairDate,
          repairBy: formData.repairBy,
          repairedQty: repaired,
          failedQty: failed,
          remarks: formData.remarks,
          images: imageUrls,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Request failed with status ${res.status}`);
      }

      // repairedQty/failedQty feed Purchase Return + the QC-resolution ledger that gates Receipt in Tally.
      invalidateSidebarCounts();
      toast.success("Repair round recorded successfully.");
      setOpen(false);
      setRefreshNonce((n) => n + 1);
    } catch (error: any) {
      toast.error(error.message || "Submission failed");
    } finally {
      setIsSubmitting(false);
    }
  };

  const tabClass =
    "text-sm sm:text-base py-1.5 px-2.5 sm:py-2 sm:px-4 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-md flex items-center gap-2 sm:gap-3 transition-all cursor-pointer text-slate-700";

  return (
    <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "pending" | "history")}
        className="w-full flex-1 flex flex-col min-h-0 gap-2"
      >
        <div className="shrink-0 flex flex-wrap items-center gap-2">
          <TabsList className="bg-muted p-1 rounded-xl h-auto grid grid-cols-2 gap-1.5 border border-border w-full sm:w-auto shadow-2xs">
            <TabsTrigger value="pending" className={tabClass}>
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
            <TabsTrigger value="history" className={tabClass}>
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
              placeholder="Search Indent, Unit No., Item, Part, Vendor, Invoice..."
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
        </div>

        <TabsContent value="pending" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
          <RepairProcessPending
            pending={pendingRows}
            onOpenForm={handleOpenForm}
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
          <RepairProcessHistory
            history={historyRows}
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

      <Dialog open={open} onOpenChange={(v) => !isSubmitting && setOpen(v)}>
        <DialogContent className="w-[95vw] sm:max-w-lg max-h-[92vh] flex flex-col p-4 sm:p-6">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2">
              <Wrench className="w-5 h-5" />
              Process Repair
            </DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto grid gap-4 py-2">
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/40 p-3">
              <div className="min-w-0">
                <Label className="text-xs text-muted-foreground">Indent No.</Label>
                <p className="font-mono font-medium text-foreground truncate">{selectedRecord?.data?.indentNumber || "-"}</p>
              </div>
              <div className="min-w-0">
                <Label className="text-xs text-muted-foreground">Item</Label>
                <p className="font-medium text-foreground truncate">{selectedRecord?.data?.itemName || "-"}</p>
              </div>
              <div className="min-w-0">
                <Label className="text-xs text-muted-foreground">Part Name</Label>
                <p className="font-medium text-foreground truncate">{selectedRecord?.data?.partName || "-"}</p>
              </div>
              <div className="min-w-0">
                <Label className="text-xs text-muted-foreground">Pending Qty</Label>
                <p className="font-medium text-foreground">{maxQty} units</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="repair-date">Repair Date *</Label>
                <Input
                  id="repair-date"
                  type="date"
                  value={formData.repairDate}
                  onChange={(e) => setFormData({ ...formData, repairDate: e.target.value })}
                  required
                />
              </div>

              <div className="grid gap-2">
                <Label>Repaired By</Label>
                <Select value={formData.repairBy} onValueChange={(v) => setFormData({ ...formData, repairBy: v })}>
                  <SelectTrigger aria-label="Repaired By">
                    <SelectValue placeholder="Select engineer" />
                  </SelectTrigger>
                  <SelectContent>
                    {engineerList.map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="repaired-qty">Repaired Qty (this round)</Label>
                <Input
                  id="repaired-qty"
                  type="number"
                  min="0"
                  step="1"
                  max={maxQty}
                  placeholder={`Pending: ${maxQty}`}
                  value={formData.repairedQty}
                  onChange={(e) => setFormData({ ...formData, repairedQty: e.target.value })}
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="failed-qty">Unrepairable / Failed Qty (this round)</Label>
                <Input
                  id="failed-qty"
                  type="number"
                  min="0"
                  step="1"
                  max={maxQty}
                  placeholder={`Pending: ${maxQty}`}
                  value={formData.failedQty}
                  onChange={(e) => setFormData({ ...formData, failedQty: e.target.value })}
                />
              </div>
            </div>

            {!qtyOk && <p className="text-red-500 text-xs">Quantities must be whole numbers, 0 or more.</p>}
            {qtyOk && roundTotal > maxQty && (
              <p className="text-red-500 text-xs">
                Repaired + Failed qty ({roundTotal}) cannot exceed pending qty ({maxQty}).
              </p>
            )}

            <div className="grid gap-2">
              <Label htmlFor="repair-photos">Photos</Label>
              <Input
                id="repair-photos"
                type="file"
                accept="image/*"
                multiple
                className="file:mr-3 file:text-xs"
                onChange={(e) => setFormData({ ...formData, images: Array.from(e.target.files || []) })}
              />
              {formData.images.length > 0 && (
                <p className="text-[11px] text-muted-foreground">{formData.images.length} file(s) selected</p>
              )}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="repair-remarks">Remarks</Label>
              <textarea
                id="repair-remarks"
                className="w-full px-3 py-2 bg-card border border-input rounded-md resize-none text-sm h-24 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                placeholder="Remarks..."
                value={formData.remarks}
                onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
              />
            </div>
          </div>

          <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={isSubmitting} className="w-full sm:w-auto">
              Cancel
            </Button>
            <Button type="button" onClick={handleSubmit} disabled={!isFormValid || isSubmitting} className="w-full sm:w-auto">
              {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {isSubmitting ? "Saving..." : "Save Repair Round"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
