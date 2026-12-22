"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { toast } from "sonner";
import { Loader2, FileText, Search, RefreshCw, ClipboardList, History } from "lucide-react";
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
import TallyEntryPending from "./tally-entry-pending";
import TallyEntryHistory from "./tally-entry-history";

const PENDING_COLUMNS = [
  { key: "indentNumber", label: "Indent No." },
  { key: "plan8", label: "Planned" },
  { key: "createdBy", label: "Created By" },
  { key: "category", label: "Category" },
  { key: "itemName", label: "Item" },
  { key: "indentQty", label: "Qty" },
  { key: "warehouse", label: "Warehouse" },
  { key: "vendorName", label: "Vendor" },
  { key: "poNumber", label: "PO Number" },
  { key: "basicValue", label: "Basic Value" },
  { key: "totalWithTax", label: "Total w/Tax" },
  { key: "poCopy", label: "PO Copy" },
  { key: "receiptLiftNumber", label: "Unit Tracking No." },
  { key: "readyQty", label: "Ready Qty" },
  { key: "invoiceNumber", label: "Invoice No." },
  { key: "invoiceDate", label: "Invoice Date" },
  { key: "qcRequirement", label: "QC Required" },
  { key: "receivedItemImage", label: "Rec. Item Img" },
  { key: "billAttachment", label: "Bill Attach" },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNumber", label: "Indent No." },
  { key: "plan8", label: "Planned" },
  { key: "actual8", label: "Actual" },
  { key: "delay8", label: "Delay" },
  { key: "createdBy", label: "Created By" },
  { key: "category", label: "Category" },
  { key: "itemName", label: "Item" },
  { key: "indentQty", label: "Qty" },
  { key: "warehouse", label: "Warehouse" },
  { key: "vendorName", label: "Vendor" },
  { key: "poNumber", label: "PO Number" },
  { key: "basicValue", label: "Basic Value" },
  { key: "totalWithTax", label: "Total w/Tax" },
  { key: "poCopy", label: "PO Copy" },
  { key: "receiptLiftNumber", label: "Unit Tracking No." },
  { key: "receivedQty", label: "Rec. Qty" },
  { key: "invoiceNumber", label: "Invoice No." },
  { key: "invoiceDate", label: "Invoice Date" },
  { key: "qcRequirement", label: "QC Required" },
  { key: "receivedItemImage", label: "Rec. Item Img" },
  { key: "billAttachment", label: "Bill Attach" },
  { key: "doneBy", label: "Tally Done By" },
  { key: "doneDate", label: "Tally Date" },
  { key: "tallyStatus", label: "Tally Status" },
  { key: "remarks", label: "Tally Remarks" },
  { key: "checkedStatus", label: "Checked" },
  { key: "checkedByAcc", label: "Checked By" },
] as const;

const FILE_FIELDS = new Set(["poCopy", "receivedItemImage", "billAttachment"]);
const DATE_FIELDS = new Set(["plan8", "actual8", "doneDate", "invoiceDate"]);

// Module-scope cache + in-flight dedupe for the lean accountant list (~200 B).
let cachedAccounts: string[] | null = null;
let accountsInFlight: Promise<string[]> | null = null;

function loadAccountsOptions(): Promise<string[]> {
  if (cachedAccounts) return Promise.resolve(cachedAccounts);
  if (!accountsInFlight) {
    accountsInFlight = fetch("/api/dropdowns?section=tally-entry-options")
      .then((res) => res.json())
      .then((json) => {
        if (!json?.success) throw new Error(json?.error || "Failed to load accountants");
        cachedAccounts = json.data?.accountsOptions || [];
        return cachedAccounts!;
      })
      .catch((err) => {
        console.error("Failed to load accountant options:", err);
        accountsInFlight = null;
        return [];
      });
  }
  return accountsInFlight;
}

function safeValue(record: any, key: string): React.ReactNode {
  const data = record?.data;
  if (!data) return "-";

  if (FILE_FIELDS.has(key)) {
    let url = data[key];
    if (!url || String(url).trim() === "" || url === "-") return "-";
    url = String(url);
    const idMatch = url.includes("drive.google.com/uc") && url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    if (idMatch) url = `https://drive.google.com/file/d/${idMatch[1]}/view`;
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
        <FileText className="w-3.5 h-3.5" />
        View
      </a>
    );
  }

  if (key === "receiptLiftNumber") return data.liftNumber || "-";

  if (key === "delay8") {
    const pDate = parseSheetDate(data.plan8);
    const aDate = parseSheetDate(data.actual8);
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
  return String(val);
}

const emptyForm = () => ({
  doneBy: "",
  submissionDate: new Date().toISOString().split("T")[0],
  remarks: "",
  checkedStatus: "",
  checkedByAcc: "",
});

export default function TallyEntry() {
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

  const pendingColumnPanel = useColumnVisibility("pfms_tally_entry_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_tally_entry_cols_history", HISTORY_COLUMNS);
  const columnPanel = activeTab === "pending" ? pendingColumnPanel : historyColumnPanel;
  const visiblePendingColumns = useMemo(
    () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
    [pendingColumnPanel.visible]
  );
  const visibleHistoryColumns = useMemo(
    () => HISTORY_COLUMNS.filter((c) => historyColumnPanel.visible[c.key] !== false),
    [historyColumnPanel.visible]
  );

  // Map keeps selected rows across page changes.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedMap, setSelectedMap] = useState<Map<string, any>>(new Map());

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [accountantList, setAccountantList] = useState<string[]>([]);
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
    fetch(`/api/tally-entry?${qs}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) {
          toast.error(json.error || "Failed to load tally entries");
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

  const handleOpenModal = () => {
    const selectedRecords = selectedIds.map((id) => selectedMap.get(id)).filter(Boolean);
    if (selectedRecords.length === 0) return;

    const firstInvoice = selectedRecords[0].data.invoiceNumber;
    setBulkError(
      selectedRecords.every((r) => r.data.invoiceNumber === firstInvoice)
        ? null
        : "Selected items have different Invoice Numbers. Cannot submit together."
    );

    const rec = selectedRecords[0].data;
    const doneByExists = !!rec.doneBy && rec.doneBy !== "-";
    setFormData({
      doneBy: doneByExists ? rec.doneBy : "",
      submissionDate: new Date().toISOString().split("T")[0],
      remarks: rec.remarks && rec.remarks !== "-" ? rec.remarks : "",
      checkedStatus: rec.checkedStatus && rec.checkedStatus !== "-" ? rec.checkedStatus : doneByExists ? "No" : "",
      checkedByAcc: rec.checkedByAcc && rec.checkedByAcc !== "-" ? rec.checkedByAcc : "",
    });
    loadAccountsOptions().then(setAccountantList);
    setIsModalOpen(true);
  };

  const handleSubmit = async () => {
    if (selectedIds.length === 0 || !formData.doneBy || !formData.checkedStatus) return;
    if (formData.checkedStatus === "Yes" && !formData.checkedByAcc) return;
    if (bulkError) return;

    setIsSubmitting(true);
    try {
      const records = selectedIds.map((liftNo) => ({
        liftNo,
        doneBy: formData.doneBy,
        doneDate: formData.submissionDate || null,
        remarks: formData.remarks,
        checkedStatus: formData.checkedStatus,
        checkedByAcc: formData.checkedStatus === "Yes" ? formData.checkedByAcc : null,
      }));

      const res = await fetch("/api/tally-entry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ records }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Request failed with status ${res.status}`);
      }

      invalidateSidebarCounts();
      toast.success(formData.checkedStatus === "Yes" ? "Tally Entry Completed (Bulk)!" : "Tally Entry Saved (Bulk Pending)");
      setIsModalOpen(false);
      setSelectedIds([]);
      setSelectedMap(new Map());
      setRefreshNonce((n) => n + 1);
    } catch (e: any) {
      console.error(e);
      toast.error(e.message || "Submission failed");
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
              placeholder="Search Indent, Unit No., Item, Vendor, PO, Invoice..."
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
              Tally Entry ({selectedIds.length})
            </Button>
          )}
        </div>

        <TabsContent value="pending" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
          <TallyEntryPending
            pending={pendingRows}
            selectedIds={selectedIds}
            onToggleRecord={toggleRecord}
            onToggleAll={toggleAllPage}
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
          <TallyEntryHistory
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

      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-md max-h-[92vh] flex flex-col p-4 sm:p-6">
          <DialogHeader className="shrink-0">
            <DialogTitle>Tally Entry ({selectedIds.length} Selected)</DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto grid gap-4 py-2">
            {bulkError && (
              <div className="bg-red-50 text-red-600 p-3 rounded-md text-sm border border-red-200">{bulkError}</div>
            )}

            <div className="grid gap-2">
              <Label>Done By *</Label>
              <Select value={formData.doneBy} onValueChange={(v) => setFormData({ ...formData, doneBy: v })}>
                <SelectTrigger>
                  <SelectValue placeholder="Select Accountant" />
                </SelectTrigger>
                <SelectContent>
                  {accountantList.map((n) => (
                    <SelectItem key={n} value={n}>{n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-2">
              <Label>Date</Label>
              <Input
                type="date"
                value={formData.submissionDate}
                onChange={(e) => setFormData({ ...formData, submissionDate: e.target.value })}
              />
            </div>

            <div className="grid gap-2">
              <Label>Remarks</Label>
              <Input
                value={formData.remarks}
                onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                placeholder="Optional..."
              />
            </div>

            <div className="grid gap-2">
              <Label>Checked *</Label>
              <Select value={formData.checkedStatus} onValueChange={(v) => setFormData({ ...formData, checkedStatus: v })}>
                <SelectTrigger>
                  <SelectValue placeholder="Select" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Yes">Yes</SelectItem>
                  <SelectItem value="No">No</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {formData.checkedStatus === "Yes" && (
              <div className="grid gap-2">
                <Label>Checked By *</Label>
                <Select value={formData.checkedByAcc} onValueChange={(v) => setFormData({ ...formData, checkedByAcc: v })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select Accountant" />
                  </SelectTrigger>
                  <SelectContent>
                    {accountantList.map((n) => (
                      <SelectItem key={n} value={n}>{n}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2">
            <Button variant="outline" onClick={() => setIsModalOpen(false)} className="w-full sm:w-auto">
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={
                !formData.doneBy ||
                !formData.checkedStatus ||
                (formData.checkedStatus === "Yes" && !formData.checkedByAcc) ||
                isSubmitting ||
                !!bulkError
              }
              className="w-full sm:w-auto"
            >
              {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
