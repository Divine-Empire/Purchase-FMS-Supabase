"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { toast } from "sonner";
import { Loader2, FileText, RefreshCw, Search, Eye, ClipboardList, History } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn, formatDateTimeDash, parseSheetDate } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { GodownField } from "@/components/godown-field";
import PurchaseReturnPending from "./purchase-return-pending";
import PurchaseReturnHistory from "./purchase-return-history";

const PENDING_COLUMNS = [
  { key: "indentNumber", label: "Indent No" },
  { key: "source", label: "Source" },
  { key: "plan6", label: "Planned" },
  { key: "liftNo", label: "Unit Tracking No" },
  { key: "itemName", label: "Item" },
  { key: "rejectedQty", label: "Rejected Qty" },
  { key: "vendor", label: "Vendor" },
  { key: "invoiceNumber", label: "Invoice No" },
  { key: "remark", label: "Remark" },
  { key: "partName", label: "Part Name" },
  { key: "serialNoWithPhoto", label: "S-No. with Photo" },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNumber", label: "Indent No" },
  { key: "source", label: "Source" },
  { key: "plan6", label: "Planned" },
  { key: "actual6", label: "Actual" },
  { key: "delay6", label: "Delay" },
  { key: "liftNo", label: "Unit Tracking No" },
  { key: "itemName", label: "Item" },
  { key: "vendor", label: "Vendor" },
  { key: "invoiceNumber", label: "Invoice No" },
  { key: "remark", label: "Remark" },
  { key: "partName", label: "Part Name" },
  { key: "serialNoWithPhoto", label: "S-No. with Photo" },
  { key: "returnedQty", label: "Return Qty" },
  { key: "returnAmount", label: "Return Amount" },
  { key: "returnReason", label: "Reason" },
  { key: "returnStatus", label: "Status" },
  { key: "returnItemImage", label: "Item Img" },
  { key: "creditNoteImage", label: "Credit Note" },
] as const;

const DATE_FIELDS = new Set(["plan6", "actual6"]);
const LINK_FIELDS = new Set(["returnItemImage", "creditNoteImage"]);

// Local calendar date (en-CA = YYYY-MM-DD); toISOString would give the UTC date before 05:30 IST.
const today = () => new Date().toLocaleDateString("en-CA");

const delayLabel = (plan: any, actual: any): React.ReactNode => {
  const p = parseSheetDate(plan);
  const a = parseSheetDate(actual);
  if (!p || !a) return "-";
  const diffMs = a.getTime() - p.getTime();
  if (diffMs <= 0) return <span className="text-emerald-700 font-semibold">0</span>;
  const days = Math.floor(diffMs / 86400000);
  const hours = Math.floor((diffMs % 86400000) / 3600000);
  const str = days > 0
    ? (hours > 0 ? `${days}d ${hours}h` : `${days} day${days > 1 ? "s" : ""}`)
    : hours > 0 ? `${hours} hr${hours > 1 ? "s" : ""}` : `${Math.floor(diffMs / 60000)} mins`;
  return <span className="text-amber-700 font-bold">{str}</span>;
};

// Module-scope cache + in-flight dedupe for the lean godown list, loaded when the form opens.
let cachedGodownOptions: string[] | null = null;
let godownsInFlight: Promise<string[]> | null = null;
function loadGodownOptions(): Promise<string[]> {
  if (cachedGodownOptions) return Promise.resolve(cachedGodownOptions);
  if (!godownsInFlight) {
    godownsInFlight = fetch("/api/dropdowns?section=material-received-options")
      .then((res) => res.json())
      .then((json) => {
        if (!json?.success || !json.data) {
          godownsInFlight = null;
          return [];
        }
        cachedGodownOptions = json.data.godownOptions || [];
        return cachedGodownOptions!;
      })
      .catch((err) => {
        console.error("Failed to load godown options:", err);
        godownsInFlight = null;
        return [];
      });
  }
  return godownsInFlight;
}

const emptyForm = () => ({
  returnedQty: "",
  returnRate: "",
  returnReason: "",
  returnStatus: "",
  returnItemImage: null as File | null,
  creditNoteImage: null as File | null,
  returnDate: today(),
});

async function uploadFile(file: File): Promise<string> {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch("/api/upload-supabase", { method: "POST", body });
  const json = await res.json();
  if (json.success) return json.url;
  throw new Error(json.error || "Upload failed");
}

export default function PurchaseReturn() {
  const { user: username, role, records: recordsAccess, defaultGodown } = useAuth();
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

  const pendingColumnPanel = useColumnVisibility("pfms_purchase_return_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_purchase_return_cols_history", HISTORY_COLUMNS);
  const columnPanel = activeTab === "pending" ? pendingColumnPanel : historyColumnPanel;
  const visiblePendingColumns = useMemo(
    () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
    [pendingColumnPanel.visible]
  );
  const visibleHistoryColumns = useMemo(
    () => HISTORY_COLUMNS.filter((c) => historyColumnPanel.visible[c.key] !== false),
    [historyColumnPanel.visible]
  );

  const [serialRecord, setSerialRecord] = useState<any>(null);

  // Process form (one source row at a time).
  const [selectedRecord, setSelectedRecord] = useState<any>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState(emptyForm);
  const [godownOptions, setGodownOptions] = useState<string[]>([]);
  const [godownLocation, setGodownLocation] = useState("");
  const [availableSerials, setAvailableSerials] = useState<{ serialNo: string; locationCode: string | null }[]>([]);
  const [selectedSerials, setSelectedSerials] = useState<string[]>([]);
  const [serialsLoading, setSerialsLoading] = useState(false);
  const serialsAbort = useRef<AbortController | null>(null);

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
    fetch(`/api/purchase-return?${qs}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) {
          toast.error(json.error || "Failed to load purchase return records");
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

  const safeValue = useCallback((record: any, key: string): React.ReactNode => {
    const data = record?.data;
    if (!data) return "-";

    if (key === "serialNoWithPhoto") {
      if (!data.serialNumbers?.length) return "-";
      return (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground hover:text-primary"
          onClick={() => setSerialRecord(record)}
          aria-label="View serial numbers and photos"
        >
          <Eye className="w-4 h-4" />
        </Button>
      );
    }

    if (key === "delay6") return delayLabel(data.plan6, data.actual6);

    const val = data[key];
    if (val === undefined || val === null || String(val).trim() === "" || val === "-") return "-";
    if (LINK_FIELDS.has(key)) {
      return (
        <a href={String(val)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
          <FileText className="w-3.5 h-3.5" />
          View
        </a>
      );
    }
    if (DATE_FIELDS.has(key)) return formatDateTimeDash(val);
    return String(val);
  }, []);

  const closeForm = useCallback(() => {
    serialsAbort.current?.abort();
    setSelectedRecord(null);
  }, []);

  const handleProcess = useCallback((rec: any) => {
    const rejectQty = Number(rec.data.rejectedQty) || 0;
    setSelectedRecord(rec);
    setFormData({ ...emptyForm(), returnedQty: rejectQty > 0 ? String(rejectQty) : "" });
    setGodownLocation(defaultGodown || "");
    setAvailableSerials([]);
    setSelectedSerials([]);
    loadGodownOptions().then(setGodownOptions);

    // Offer this lift's still-returnable serials; the ones Material Testing already
    // listed as rejected are pre-selected (up to the return qty). Abort guards against a
    // slower response for a previously opened row overwriting this one.
    serialsAbort.current?.abort();
    const controller = new AbortController();
    serialsAbort.current = controller;
    setSerialsLoading(true);
    fetch(`/api/purchase-return/serials?liftNo=${encodeURIComponent(rec.data.liftNo)}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) {
          toast.error(json.error || "Failed to load serial numbers");
          return;
        }
        const list: { serialNo: string; locationCode: string | null }[] = json.serials || [];
        const listed: string[] = rec.data.serialNumbers || [];
        setAvailableSerials(list);
        setSelectedSerials(list.map((s) => s.serialNo).filter((no) => listed.includes(no)).slice(0, rejectQty));
      })
      .catch((err) => {
        if (err.name !== "AbortError") console.error("Failed to load serials:", err);
      })
      .finally(() => {
        if (!controller.signal.aborted) setSerialsLoading(false);
      });
  }, [defaultGodown]);

  const originalQty = Number(selectedRecord?.data.rejectedQty) || 0;
  const qty = Number(formData.returnedQty) || 0;
  const rate = Number(formData.returnRate) || 0;
  const returnAmount = (qty * rate).toFixed(2);

  const isFormValid =
    Number.isInteger(qty) && qty > 0 && qty <= originalQty &&
    formData.returnRate !== "" && rate >= 0 &&
    !!formData.returnReason.trim() &&
    !!formData.returnStatus &&
    !!formData.returnDate &&
    !serialsLoading &&
    // A serialized lift: exactly the units being returned must be picked.
    (availableSerials.length === 0 || selectedSerials.length === qty);

  const handleSubmit = async () => {
    if (!selectedRecord || !isFormValid) return;
    setIsSubmitting(true);
    const toastId = toast.loading("Processing Return...");
    try {
      const [itemImgUrl, creditImgUrl] = await Promise.all([
        formData.returnItemImage ? uploadFile(formData.returnItemImage) : "",
        formData.creditNoteImage ? uploadFile(formData.creditNoteImage) : "",
      ]);

      const res = await fetch("/api/purchase-return", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          liftNo: selectedRecord.data.liftNo,
          sourceId: selectedRecord.data.sourceId,
          returnedQty: qty,
          returnRate: formData.returnRate,
          returnReason: formData.returnReason,
          returnStatus: formData.returnStatus,
          returnItemImage: itemImgUrl,
          creditNoteImage: creditImgUrl,
          returnDate: formData.returnDate,
          username,
          godownLocation,
          serialNumbers: selectedSerials,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || `Request failed with status ${res.status}`);

      invalidateSidebarCounts();
      toast.success("Return processed successfully!", { id: toastId });
      closeForm();
      setRefreshNonce((n) => n + 1);
    } catch (err: any) {
      toast.error(err.message || "Failed to submit", { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  const tabClass =
    "text-sm py-1.5 px-3 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-md inline-flex items-center gap-2 whitespace-nowrap transition-all cursor-pointer";

  return (
    <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "pending" | "history")}
        className="w-full flex-1 flex flex-col min-h-0 gap-2"
      >
        <div className="shrink-0 flex flex-wrap items-center gap-2">
          <TabsList className="bg-muted p-1 rounded-xl h-auto inline-flex gap-1 border border-border shadow-2xs">
            <TabsTrigger value="pending" className={tabClass}>
              <ClipboardList className="w-4 h-4 opacity-80 shrink-0" />
              <span className="font-bold">Pending</span>
              <Badge
                variant="secondary"
                className={cn(
                  "px-2 py-0 font-extrabold rounded-full text-xs min-w-[22px] text-center border-none",
                  activeTab === "pending" ? "bg-white text-red-600" : "bg-red-100 text-red-700"
                )}
              >
                {pendingCount}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="history" className={tabClass}>
              <History className="w-4 h-4 opacity-80 shrink-0" />
              <span className="font-bold">History</span>
              <Badge
                variant="secondary"
                className={cn(
                  "px-2 py-0 font-bold rounded-full text-xs min-w-[22px] text-center border-none",
                  activeTab === "history" ? "bg-white text-emerald-600" : "bg-green-100 text-green-800"
                )}
              >
                {historyCount}
              </Badge>
            </TabsTrigger>
          </TabsList>

          <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search Indent, Unit No., Item, Vendor, Invoice..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="h-9 pl-9 bg-card border-input"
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
          <PurchaseReturnPending
            pending={pendingRows}
            onProcess={handleProcess}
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
          <PurchaseReturnHistory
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

      <Dialog open={!!selectedRecord} onOpenChange={(o) => { if (!o) closeForm(); }}>
        <DialogContent className="w-[95vw] sm:max-w-3xl max-h-[92vh] flex flex-col p-4 sm:p-6">
          <DialogHeader className="shrink-0">
            <DialogTitle>Process Purchase Return</DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-4 py-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-border bg-muted/40 p-3 text-sm">
              <div className="min-w-0">
                <Label className="text-xs text-muted-foreground">Indent No</Label>
                <p className="font-mono font-medium truncate">{selectedRecord?.data.indentNumber || "-"}</p>
              </div>
              <div className="min-w-0">
                <Label className="text-xs text-muted-foreground">Unit Tracking No</Label>
                <p className="font-mono font-medium truncate">{selectedRecord?.data.liftNo || "-"}</p>
              </div>
              <div className="min-w-0">
                <Label className="text-xs text-muted-foreground">Item</Label>
                <p className="font-medium truncate">{selectedRecord?.data.itemName || "-"}</p>
              </div>
              <div className="min-w-0">
                <Label className="text-xs text-muted-foreground">Source</Label>
                <p className="font-medium truncate">{selectedRecord?.data.source || "-"}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <Label>Return Qty * (Max: {originalQty})</Label>
                <Input
                  type="number"
                  min="1"
                  step="1"
                  max={originalQty}
                  value={formData.returnedQty}
                  onChange={(e) => setFormData((prev) => ({ ...prev, returnedQty: e.target.value }))}
                  placeholder={`Max: ${originalQty}`}
                  className={qty > originalQty ? "border-red-500" : ""}
                />
                {qty > originalQty && <p className="text-red-500 text-xs mt-1">Cannot exceed reject qty ({originalQty})</p>}
              </div>
              <div>
                <Label>Return Rate *</Label>
                <Input
                  type="number"
                  min="0"
                  value={formData.returnRate}
                  onChange={(e) => setFormData((prev) => ({ ...prev, returnRate: e.target.value }))}
                />
              </div>
              <div>
                <Label>Return Amount</Label>
                <Input value={returnAmount} readOnly className="bg-muted" />
              </div>
              <div>
                <Label>Return Date *</Label>
                <Input
                  type="date"
                  value={formData.returnDate}
                  onChange={(e) => setFormData((prev) => ({ ...prev, returnDate: e.target.value }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label>Return Reason *</Label>
                <Input
                  value={formData.returnReason}
                  onChange={(e) => setFormData((prev) => ({ ...prev, returnReason: e.target.value }))}
                />
              </div>
              <div>
                <Label>Status *</Label>
                <Select value={formData.returnStatus} onValueChange={(v) => setFormData((prev) => ({ ...prev, returnStatus: v }))}>
                  <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Debit Note">Debit Note</SelectItem>
                    <SelectItem value="Replaced (DN)">Replaced (DN)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <GodownField
                label="Returning from (godown)"
                value={godownLocation}
                onChange={setGodownLocation}
                options={godownOptions}
                lockedTo={defaultGodown}
              />
            </div>

            {(serialsLoading || availableSerials.length > 0) && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>
                    Serial Numbers being returned *{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({selectedSerials.length} of {qty} selected)
                    </span>
                  </Label>
                  {serialsLoading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
                </div>
                <div className="max-h-48 overflow-y-auto rounded-md border border-border p-3 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2">
                  {availableSerials.map((s) => {
                    const checked = selectedSerials.includes(s.serialNo);
                    const limitReached = !checked && selectedSerials.length >= qty;
                    return (
                      <label
                        key={s.serialNo}
                        className={cn("flex items-center gap-2 text-xs", limitReached ? "text-muted-foreground" : "cursor-pointer")}
                        title={s.locationCode ? `Currently in ${s.locationCode}` : undefined}
                      >
                        <Checkbox
                          checked={checked}
                          disabled={limitReached}
                          onCheckedChange={(c) =>
                            setSelectedSerials((prev) => (c ? [...prev, s.serialNo] : prev.filter((x) => x !== s.serialNo)))
                          }
                        />
                        <span className="font-mono truncate">{s.serialNo}</span>
                      </label>
                    );
                  })}
                </div>
                {!serialsLoading && selectedSerials.length !== qty && (
                  <p className="text-xs text-amber-600">Select exactly {qty} serial number(s) to return.</p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label>Return Item Image</Label>
                <Input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    setFormData((prev) => ({ ...prev, returnItemImage: file }));
                  }}
                />
              </div>
              <div>
                <Label>Credit Note Image</Label>
                <Input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    setFormData((prev) => ({ ...prev, creditNoteImage: file }));
                  }}
                />
              </div>
            </div>
          </div>

          <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2">
            <Button type="button" variant="outline" onClick={closeForm} disabled={isSubmitting} className="w-full sm:w-auto">
              Cancel
            </Button>
            <Button type="button" onClick={handleSubmit} disabled={isSubmitting || !isFormValid} className="w-full sm:w-auto">
              {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Submit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!serialRecord} onOpenChange={(o) => { if (!o) setSerialRecord(null); }}>
        <DialogContent className="w-[95vw] sm:max-w-md max-h-[80vh] flex flex-col p-0 overflow-hidden">
          <DialogHeader className="p-4 bg-muted/40 border-b border-border shrink-0">
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              <Eye className="w-4 h-4 text-primary" />
              S-No. & Photo Details
            </DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="p-2.5 bg-muted/40 border border-border rounded-lg text-xs space-y-1">
              <div><span className="font-semibold text-muted-foreground">Indent:</span> {serialRecord?.data?.indentNumber || "-"}</div>
              <div><span className="font-semibold text-muted-foreground">Item:</span> {serialRecord?.data?.itemName || "-"}</div>
            </div>
            <div className="space-y-2">
              {((serialRecord?.data?.serialNumbers || []) as string[]).map((serial, idx) => {
                const imageUrl = serialRecord?.data?.images?.[idx];
                return (
                  <div key={idx} className="flex items-center justify-between gap-2 p-2 bg-muted/40 border border-border rounded-lg text-xs">
                    <span className="font-semibold text-muted-foreground">#{idx + 1}</span>
                    <span className="font-medium truncate max-w-[150px]" title={serial}>{serial}</span>
                    {imageUrl ? (
                      <a href={imageUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold text-primary hover:underline flex items-center gap-1">
                        <FileText className="w-3.5 h-3.5" />
                        View Image
                      </a>
                    ) : (
                      <span className="text-[10px] text-muted-foreground italic">No image</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <DialogFooter className="p-3 bg-muted/40 border-t border-border shrink-0">
            <Button variant="outline" size="sm" onClick={() => setSerialRecord(null)} className="text-xs">
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
