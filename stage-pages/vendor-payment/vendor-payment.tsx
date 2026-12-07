"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { toast } from "sonner";
import { Loader2, FileText, RefreshCw, Upload, CheckCircle, CalendarIcon, Banknote, Search } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { format } from "date-fns";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn, formatDate, getFmsTimestamp, canViewPurchaserRecord } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { ScrollArea } from "@/components/ui/scroll-area";
import VendorPaymentPending from "./vendor-payment-pending";
import VendorPaymentHistory from "./vendor-payment-history";

const PENDING_COLUMNS = [
  { key: "invoiceNo", label: "Invoice" },
  { key: "totalVal", label: "Total Amt" },
  { key: "totalPaid", label: "Paid" },
  { key: "pendingAmount", label: "Pending" },
  { key: "plan1", label: "Planned" },
  { key: "invoiceDate", label: "Inv. Date" },
  { key: "dueDate", label: "Due Date" },
  { key: "vendor", label: "Vendor" },
  { key: "poNumber", label: "PO Number" },
  { key: "invoiceCopy", label: "Invoice Copy" },
  { key: "totalRcvd", label: "Total Rcvd." },
  { key: "qty", label: "Rec. Qty" },
  { key: "receivedItems", label: "Rec. Items" },
] as const;

const HISTORY_COLUMNS = [
  { key: "date", label: "Payment Date" },
  { key: "invoiceNo", label: "Invoice" },
  { key: "vendor", label: "Vendor" },
  { key: "planned", label: "Planned" },
  { key: "actual", label: "Actual" },
  { key: "delay", label: "Delay" },
  { key: "amountPaid", label: "Amount Paid" },
  { key: "mode", label: "Payment Mode" },
  { key: "status", label: "Status" },
  { key: "proof", label: "Proof" },
] as const;

const ALL_PENDING_KEYS = PENDING_COLUMNS.map(c => c.key);

const toDate = (val: any): string => formatDate(val);

const parseNum = (val: any): number =>
  parseFloat(String(val || 0).replace(/,/g, "")) || 0;

const gsNow = (): string => getFmsTimestamp();

const formatAmount = (val: any): string => {
  const num = parseNum(val);
  return `₹ ${num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const parseDateString = (dateStr: any): Date | null => {
  if (!dateStr || dateStr === "-" || dateStr === "—") return null;
  if (dateStr instanceof Date) return dateStr;
  const str = String(dateStr).trim();
  
  const parts = str.split('-');
  if (parts.length === 3) {
    const day = parseInt(parts[0], 10);
    const monStr = parts[1].toLowerCase();
    let year = parseInt(parts[2], 10);
    if (year < 100) year += 2000;

    const months: Record<string, number> = {
      jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
      jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
    };
    const month = months[monStr.substring(0, 3)];
    if (month !== undefined && !isNaN(day) && !isNaN(year)) {
      return new Date(year, month, day);
    }
  }
  
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) return parsed;
  return null;
};

const isDueDateOverdueOrToday = (dueDateStr: any): boolean => {
  const dueDate = parseDateString(dueDateStr);
  if (!dueDate) return false;
  
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  dueDate.setHours(0, 0, 0, 0);
  
  return dueDate.getTime() <= today.getTime();
};

const formatToDdMonYyyy = (dateVal: any): string => {
  const d = parseDateString(dateVal);
  if (!d || isNaN(d.getTime())) return "-";
  
  const day = String(d.getDate()).padStart(2, "0");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mon = months[d.getMonth()];
  const year = d.getFullYear();
  
  return `${day}-${mon}-${year}`;
};

const safeValue = (val: any) => {
  if (!val || val === "-" || val === "") return "-";
  if (typeof val === "string" && (val.startsWith("http") || val.includes("drive.google"))) {
    let displayUrl = val;
    if (displayUrl.includes("drive.google.com/uc")) {
      const idMatch = displayUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);
      if (idMatch && idMatch[1]) {
        displayUrl = `https://drive.google.com/file/d/${idMatch[1]}/view`;
      }
    }
    return (
      <a href={displayUrl} target="_blank" rel="noopener noreferrer"
        className="text-blue-600 hover:underline flex items-center gap-1 justify-center">
        <FileText className="w-3 h-3" /> View
      </a>
    );
  }
  return String(val);
};

const defaultBulkForm = () => ({
  paymentMode: "",
  paymentDate: new Date() as Date | undefined,
  proof: null as File | null,
});

// History (the payment-log tab) is fetched lazily — only once the user opens that tab —
// and paginated server-side, since it grows unboundedly over time unlike Pending (bounded
// by open invoices). Default page size stays small (100) until search narrows it (200).
const HISTORY_DEFAULT_LIMIT = 100;
const HISTORY_FILTERED_LIMIT = 200;

export default function VendorPayment() {
  const { role, records: recordsAccess } = useAuth();
  const [records, setRecords] = useState<any[]>([]);
  const [historyRecords, setHistoryRecords] = useState<any[]>([]);
  const [historyCount, setHistoryCount] = useState(0);
  const [historyTotalCount, setHistoryTotalCount] = useState(0);
  const [historyPage, setHistoryPage] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");
  const [searchTerm, setSearchTerm] = useState("");
  const warehouseOptions = useWarehouseOptions();
  const [locationFilter, setLocationFilter] = useState("All");
  const [selectedPendingColumns, setSelectedPendingColumns] = useState<string[]>(ALL_PENDING_KEYS);

  const [sortConfig, setSortConfig] = useState<{ key: string, direction: 'asc' | 'desc' } | null>(null);
  const [showOverdueOnly, setShowOverdueOnly] = useState(false);

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkStep, setBulkStep] = useState<"vendor" | "invoices">("vendor");
  const [selectedVendor, setSelectedVendor] = useState("");
  const [vendorSearch, setVendorSearch] = useState("");
  const [bulkInvoices, setBulkInvoices] = useState<Record<string, { selected: boolean; payAmount: string; originalPending: number }>>({});
  const [bulkFormData, setBulkFormData] = useState(defaultBulkForm);

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams({ view: "pending" });
      if (role) params.set("role", role);
      if (recordsAccess) params.set("records", recordsAccess);

      const res = await fetch(`/api/vendor-payment?${params.toString()}`);
      const json = await res.json();
      if (json.success) {
        setRecords(json.pending || []);
        setHistoryCount(json.historyCount || 0);
      } else {
        throw new Error(json.error || "Failed to fetch data");
      }
    } catch (e: any) {
      console.error(e);
      toast.error(e.message || "Failed to load data");
    } finally {
      setIsLoading(false);
    }
  }, [role, recordsAccess]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const historyLoadedRef = React.useRef(false);
  const historyHasSearch = activeTab === "history" && !!searchTerm;
  const historyLimit = historyHasSearch ? HISTORY_FILTERED_LIMIT : HISTORY_DEFAULT_LIMIT;

  const fetchHistory = useCallback(async () => {
    setIsHistoryLoading(true);
    try {
      const params = new URLSearchParams({
        view: "history",
        page: String(historyPage),
      });
      if (searchTerm) params.set("search", searchTerm);
      if (locationFilter !== "All") params.set("location", locationFilter);
      if (role) params.set("role", role);
      if (recordsAccess) params.set("records", recordsAccess);

      const res = await fetch(`/api/vendor-payment?${params.toString()}`);
      const json = await res.json();
      if (json.success) {
        setHistoryRecords(json.history || []);
        setHistoryTotalCount(json.totalCount || 0);
      } else {
        toast.error(json.error || "Failed to load payment history");
      }
    } catch (e) {
      console.error("History fetch error:", e);
      toast.error("Failed to load payment history");
    }
    setIsHistoryLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyPage, searchTerm, locationFilter, role, recordsAccess]);

  // History only loads once the user opens that tab, and again on page/search change
  // while it's active. Search is debounced; the first load on tab-open is immediate.
  useEffect(() => {
    if (activeTab !== "history") return;
    const debounceMs = historyLoadedRef.current ? 300 : 0;
    const timer = setTimeout(() => {
      historyLoadedRef.current = true;
      fetchHistory();
    }, debounceMs);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, historyPage, searchTerm, locationFilter]);

  // Changing search or location resets History back to page 0.
  useEffect(() => {
    setHistoryPage(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchTerm, locationFilter]);

  const searchLower = useMemo(() => searchTerm.toLowerCase(), [searchTerm]);

  // Purchaser-based record access: only show records this user is allowed to see.
  const visibleRecords = useMemo(
    () => records.filter((r) => canViewPurchaserRecord(r.data?.purchaser, recordsAccess, role)),
    [records, recordsAccess, role]
  );
  // historyRecords is already filtered/searched/paginated server-side (see fetchHistory
  // above) — used as-is, no client-side re-filtering.

  const filteredRecords = useMemo(() => {
    let result = visibleRecords.filter(r => {
      if (locationFilter !== "All" && r.data.warehouseLocation !== locationFilter) return false;
      if (!searchLower) return true;
      return (
        String(r.data.invoiceNo || "").toLowerCase().includes(searchLower) ||
        String(r.data.vendor || "").toLowerCase().includes(searchLower) ||
        String(r.data.receivedItems || "").toLowerCase().includes(searchLower) ||
        String(r.data.poNumber || "").toLowerCase().includes(searchLower) ||
        String(r.data.dueDate || "").toLowerCase().includes(searchLower)
      );
    });

    if (showOverdueOnly) {
      result = result.filter(r => isDueDateOverdueOrToday(r.data.dueDate));
    }

    if (sortConfig !== null) {
      result.sort((a, b) => {
        if (sortConfig.key === 'dueDate') {
          const dateA = parseDateString(a.data.dueDate)?.getTime() || 0;
          const dateB = parseDateString(b.data.dueDate)?.getTime() || 0;

          if (dateA < dateB) return sortConfig.direction === 'asc' ? -1 : 1;
          if (dateA > dateB) return sortConfig.direction === 'asc' ? 1 : -1;
          return 0;
        }
        return 0;
      });
    }
    return result;
  }, [visibleRecords, searchLower, sortConfig, showOverdueOnly, locationFilter]);

  const filteredHistoryRecords = historyRecords;

  const uniqueVendors = useMemo(() => {
    const names = Array.from(new Set(visibleRecords.map(r => r.data.vendor).filter(Boolean)));
    return (names as string[]).sort();
  }, [visibleRecords]);

  const filteredVendors = useMemo(() => {
    if (!vendorSearch) return uniqueVendors;
    const lower = vendorSearch.toLowerCase();
    return uniqueVendors.filter(v => v.toLowerCase().includes(lower));
  }, [uniqueVendors, vendorSearch]);

  const bulkTotalToPay = useMemo(() =>
    Object.values(bulkInvoices)
      .filter(i => i.selected)
      .reduce((sum, item) => sum + (parseFloat(item.payAmount) || 0), 0),
    [bulkInvoices]);

  const visiblePendingColumns = useMemo(() =>
    PENDING_COLUMNS.filter(c => selectedPendingColumns.includes(c.key)),
    [selectedPendingColumns]);

  const handleColumnToggle = useCallback((key: string, checked: boolean) => {
    setSelectedPendingColumns(prev =>
      checked ? [...prev, key] : prev.filter(k => k !== key)
    );
  }, []);

  const handleSort = useCallback((key: string) => {
    let direction: 'asc' | 'desc' = 'asc';
    if (sortConfig && sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  }, [sortConfig]);

  const handleBulkOpen = useCallback(() => {
    setBulkOpen(true);
    setBulkStep("vendor");
    setSelectedVendor("");
    setVendorSearch("");
    setBulkInvoices({});
    setBulkFormData(defaultBulkForm());
  }, []);

  const handleVendorSelect = useCallback((vendorName: string) => {
    setSelectedVendor(vendorName);
    const vendorInvoices = records.filter(r => r.data.vendor === vendorName);
    const initialMap: Record<string, { selected: boolean; payAmount: string; originalPending: number }> = {};
    vendorInvoices.forEach(inv => {
      initialMap[inv.id] = {
        selected: false,
        payAmount: inv.data.pendingAmount.toFixed(2),
        originalPending: inv.data.pendingAmount,
      };
    });
    setBulkInvoices(initialMap);
    setBulkStep("invoices");
  }, [records]);

  const handleBulkInvoiceToggle = useCallback((id: string, checked: boolean) => {
    setBulkInvoices(prev => ({ ...prev, [id]: { ...prev[id], selected: checked } }));
  }, []);

  const handleBulkAmountChange = useCallback((id: string, val: string) => {
    setBulkInvoices(prev => ({ ...prev, [id]: { ...prev[id], payAmount: val } }));
  }, []);

  const handlePaymentModeChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) =>
    setBulkFormData(prev => ({ ...prev, paymentMode: e.target.value })), []);
  const handlePaymentDateChange = useCallback((date: Date | undefined) =>
    date && setBulkFormData(prev => ({ ...prev, paymentDate: date })), []);
  const handleProofChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) =>
    setBulkFormData(prev => ({ ...prev, proof: e.target.files?.[0] || null })), []);

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) =>
    setSearchTerm(e.target.value), []);
  const handleVendorSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) =>
    setVendorSearch(e.target.value), []);
  const handleBackToVendors = useCallback(() => setBulkStep("vendor"), []);
  const handleCloseBulk = useCallback(() => setBulkOpen(false), []);

  const handleBulkSubmit = useCallback(async () => {
    const selectedIds = Object.keys(bulkInvoices).filter(id => bulkInvoices[id].selected);

    if (selectedIds.length === 0) { toast.error("Please select at least one invoice."); return; }
    if (bulkTotalToPay <= 0) { toast.error("Total payment amount must be greater than 0."); return; }
    if (!bulkFormData.paymentMode) { toast.error("Please enter payment details (Mode)."); return; }

    setIsSubmitting(true);
    const toastId = toast.loading("Processing Bulk Payment...");

    try {
      let proofUrl = "";
      if (bulkFormData.proof) {
        const fData = new FormData();
        fData.append("file", bulkFormData.proof);
        const upRes = await fetch("/api/upload-supabase", {
          method: "POST",
          body: fData,
        });
        const upJson = await upRes.json();
        if (!upRes.ok || !upJson.success) {
          throw new Error(upJson.error || "File upload failed");
        }
        proofUrl = upJson.fileUrl;
      }

      const payments = selectedIds.map(id => {
        const rec = records.find(r => r.id === id);
        const payInfo = bulkInvoices[id];
        return {
          liftNo: rec ? rec.id : id,
          payAmount: parseFloat(payInfo.payAmount) || 0
        };
      }).filter(p => p.payAmount > 0);

      const res = await fetch("/api/vendor-payment", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          payments,
          paymentMode: bulkFormData.paymentMode,
          paymentDate: bulkFormData.paymentDate,
          proofUrl,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Payment submission failed");
      }

      invalidateSidebarCounts();
      toast.success(`Processed ${payments.length} payments!`, { id: toastId });
      setBulkOpen(false);
      fetchData();
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || "Bulk Payment Failed", { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  }, [bulkInvoices, bulkTotalToPay, bulkFormData, records, fetchData]);

  return (
    <div className="flex flex-col min-h-screen bg-slate-50/30">
      <div className="sticky top-0 z-30 bg-white/80 backdrop-blur-md border-b shadow-sm">
        <div className="max-w-[1600px] mx-auto">
          <div className="p-4 md:p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-3">
                <span className="w-10 h-10 bg-emerald-600 rounded-lg flex items-center justify-center shadow-emerald-200 shadow-lg">
                  <Banknote className="w-6 h-6 text-white" />
                </span>
                Stage 13: Vendor Payments
              </h1>
              <p className="text-slate-500 text-sm mt-1 ml-13">Process and track vendor invoice payments</p>
            </div>

            <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
              <Button
                onClick={handleBulkOpen}
                className="bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-700 hover:to-green-700 text-white shadow-md hover:shadow-lg transition-all duration-200 ease-in-out transform hover:-translate-y-0.5 gap-2 px-6 h-10 rounded-xl"
              >
                <Banknote className="w-4 h-4" /> Payment
              </Button>

              <div className="relative flex-1 md:w-64 group">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-emerald-500 transition-colors" />
                <Input
                  placeholder="Search invoice, vendor, PO..."
                  value={searchTerm}
                  onChange={handleSearchChange}
                  className="pl-10 bg-slate-50 border-slate-200 focus:bg-white focus:ring-2 focus:ring-emerald-100 transition-all h-10 rounded-xl shadow-none"
                />
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowOverdueOnly(prev => !prev)}
                  className={cn(
                    "h-10 rounded-xl border-slate-200 bg-white hover:bg-slate-50 gap-2 whitespace-nowrap px-4 transition-all duration-200",
                    showOverdueOnly && "border-red-200 bg-red-50 text-red-700 hover:bg-red-100/50 shadow-sm"
                  )}
                  title={showOverdueOnly ? "Show All Invoices" : "Show Overdue Invoices"}
                >
                  <span className="text-sm font-medium">Due Records</span>
                </Button>

                <Select value={locationFilter} onValueChange={(val) => setLocationFilter(val)}>
                  <SelectTrigger className="h-10 w-40 rounded-xl border-slate-200 bg-white hover:bg-slate-50">
                    <SelectValue placeholder="All Locations" />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    <SelectItem value="All">All Locations</SelectItem>
                    {warehouseOptions.map((loc) => (
                      <SelectItem key={loc} value={loc}>{loc}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select value="" onValueChange={() => { }}>
                  <SelectTrigger className="h-10 w-32 rounded-xl border-slate-200 bg-white hover:bg-slate-50">
                    <SelectValue placeholder="Columns" />
                  </SelectTrigger>
                  <SelectContent className="max-h-80 min-w-[200px] p-2 bg-white">
                    <div className="mb-2 px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">Visible Columns</div>
                    {PENDING_COLUMNS.map(c => (
                      <div key={c.key} className="flex items-center p-2 gap-2 hover:bg-slate-50 rounded-lg cursor-pointer transition-colors" onClick={() => handleColumnToggle(c.key, !selectedPendingColumns.includes(c.key))}>
                        <Checkbox
                          checked={selectedPendingColumns.includes(c.key)}
                          onCheckedChange={(chk) => handleColumnToggle(c.key, !!chk)}
                          className="data-[state=checked]:bg-emerald-600 border-slate-300"
                        />
                        <span className="text-sm text-slate-600 font-medium leading-none">{c.label}</span>
                      </div>
                    ))}
                  </SelectContent>
                </Select>

                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => {
                    fetchData();
                    if (activeTab === "history") fetchHistory();
                  }}
                  disabled={isLoading || isHistoryLoading}
                  className="h-10 w-10 rounded-xl bg-white hover:bg-slate-50 border-slate-200 flex-shrink-0"
                >
                  <RefreshCw className={`w-4 h-4 text-slate-600 ${isLoading || isHistoryLoading ? "animate-spin" : ""}`} />
                </Button>
              </div>
            </div>
          </div>

          <div className="px-6 pb-2">
            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)} className="w-full">
              <TabsList className="bg-slate-200/50 p-1 rounded-xl h-11 inline-flex w-auto mb-2">
                <TabsTrigger
                  value="pending"
                  className="rounded-lg px-6 data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:text-emerald-600 transition-all font-medium"
                >
                  Pending Invoices ({filteredRecords.length})
                </TabsTrigger>
                <TabsTrigger
                  value="history"
                  className="rounded-lg px-6 data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:text-emerald-600 transition-all font-medium"
                >
                  Payment History ({historyLoadedRef.current ? historyTotalCount : historyCount})
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </div>
      </div>

      <div className="p-4 md:p-6 max-w-[1600px] mx-auto w-full flex-1">
        {isLoading && records.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-80 bg-white border border-slate-200 rounded-3xl shadow-sm">
            <div className="relative mb-6">
              <div className="w-16 h-16 border-4 border-emerald-50 border-t-emerald-600 rounded-full animate-spin"></div>
              <Banknote className="w-7 h-7 text-emerald-600 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 animate-pulse" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Synchronizing Payments</h3>
            <p className="text-slate-500 mt-1 max-w-sm text-center">Fetching verified invoices and payment history from server...</p>
          </div>
        ) : (
          <div className="bg-white border border-slate-100 rounded-3xl shadow-sm overflow-hidden flex flex-col h-full ring-1 ring-slate-400/5">
            <Tabs value={activeTab} className="w-full flex flex-col h-full">
              <TabsContent value="pending" className="flex-1 mt-0 focus-visible:outline-none">
                <VendorPaymentPending
                  filteredRecords={filteredRecords}
                  visiblePendingColumns={visiblePendingColumns}
                  isDueDateOverdueOrToday={isDueDateOverdueOrToday}
                  formatAmount={formatAmount}
                  formatToDdMonYyyy={formatToDdMonYyyy}
                  safeValue={safeValue}
                />
              </TabsContent>

              <TabsContent value="history" className="flex-1 mt-0 focus-visible:outline-none">
                {isHistoryLoading ? (
                  <div className="flex flex-col items-center justify-center py-24 text-slate-500">
                    <Loader2 className="w-8 h-8 animate-spin mb-3 text-emerald-600" />
                    <p className="font-medium">Loading payment history...</p>
                  </div>
                ) : (
                  <>
                    <VendorPaymentHistory
                      filteredHistoryRecords={filteredHistoryRecords}
                      HISTORY_COLUMNS={HISTORY_COLUMNS}
                      formatAmount={formatAmount}
                      safeValue={safeValue}
                    />
                    {historyTotalCount > historyLimit && (
                      <div className="flex items-center justify-between mt-3 px-4 pb-4 text-sm text-slate-600">
                        {historyHasSearch ? (
                          <>
                            <span>
                              Showing {historyPage * historyLimit + 1}-
                              {Math.min((historyPage + 1) * historyLimit, historyTotalCount)} of {historyTotalCount}
                            </span>
                            <div className="flex items-center gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={historyPage === 0 || isHistoryLoading}
                                onClick={() => setHistoryPage((p) => Math.max(0, p - 1))}
                              >
                                Previous
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={(historyPage + 1) * historyLimit >= historyTotalCount || isHistoryLoading}
                                onClick={() => setHistoryPage((p) => p + 1)}
                              >
                                Next
                              </Button>
                            </div>
                          </>
                        ) : (
                          <span>
                            Showing first {historyLimit} of {historyTotalCount} — search to see more
                          </span>
                        )}
                      </div>
                    )}
                  </>
                )}
              </TabsContent>
            </Tabs>
          </div>
        )}
      </div>

      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto bg-white rounded-xl shadow-lg border">
          <DialogHeader>
            <DialogTitle>Processing Payment</DialogTitle>
            <DialogDescription>
              {bulkStep === "vendor"
                ? "Select a vendor to view pending invoices."
                : `Process payments for ${selectedVendor}`}
            </DialogDescription>
          </DialogHeader>

          {bulkStep === "vendor" ? (
            <div className="space-y-4 py-4 min-h-[300px]">
              <Input
                placeholder="Search vendor..."
                value={vendorSearch}
                onChange={handleVendorSearchChange}
                className="mb-4"
              />
              <ScrollArea className="h-[300px] border rounded-md p-2">
                {filteredVendors.length === 0 ? (
                  <div className="text-center text-gray-500 py-10">No pending vendors found</div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {filteredVendors.map(vendor => (
                      <Button
                        key={vendor}
                        variant="outline"
                        className="justify-start h-auto py-3 px-4 text-left"
                        onClick={() => handleVendorSelect(vendor)}
                      >
                        {vendor}
                      </Button>
                    ))}
                  </div>
                )}
              </ScrollArea>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                <table className="w-full text-sm text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 w-[50px]"></th>
                      <th className="px-4 py-3 font-bold text-slate-700">Invoice</th>
                      <th className="px-4 py-3 font-bold text-slate-700">Date</th>
                      <th className="px-4 py-3 font-bold text-slate-700 text-right">Total Amt</th>
                      <th className="px-4 py-3 font-bold text-slate-700 text-right">Total Paid</th>
                      <th className="px-4 py-3 font-bold text-slate-700 text-right">Pending</th>
                      <th className="px-4 py-3 font-bold text-slate-700 w-[150px]">Pay Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white font-medium">
                    {Object.keys(bulkInvoices).map(id => {
                      const rec = records.find(r => r.id === id);
                      if (!rec) return null;
                      const info = bulkInvoices[id];
                      return (
                        <tr key={id} className={cn(
                          "transition-colors hover:bg-slate-50/50",
                          info.selected ? "bg-emerald-50/30" : ""
                        )}>
                          <td className="px-4 py-3">
                            <Checkbox
                              checked={info.selected}
                              onCheckedChange={c => handleBulkInvoiceToggle(id, !!c)}
                              className="data-[state=checked]:bg-emerald-600 border-slate-300"
                            />
                          </td>
                          <td className="px-4 py-3 font-bold text-slate-900">{rec.data.invoiceNo}</td>
                          <td className="px-4 py-3 text-slate-600">{rec.data.invoiceDate}</td>
                          <td className="px-4 py-3 text-right text-slate-600 italic">{formatAmount(rec.data.totalVal)}</td>
                          <td className="px-4 py-3 text-right text-slate-600 italic">{formatAmount(rec.data.totalPaid)}</td>
                          <td className="px-4 py-3 text-right text-red-600 font-bold">{formatAmount(info.originalPending)}</td>
                          <td className="px-4 py-3">
                            <div className="relative">
                              <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-[10px] font-bold">₹</span>
                              <Input
                                type="number"
                                className="h-9 pl-5 w-full bg-slate-50 border-slate-200 focus:bg-white transition-all rounded-lg"
                                value={info.payAmount}
                                onChange={e => handleBulkAmountChange(id, e.target.value)}
                                disabled={!info.selected}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-2 gap-6 p-4 bg-gray-50 rounded-lg">
                <div className="space-y-4">
                  <div>
                    <Label>Payment Mode / Details *</Label>
                    <Input
                      placeholder="IMPS / RTGS / Cheque Details"
                      value={bulkFormData.paymentMode}
                      onChange={handlePaymentModeChange}
                      className="bg-white"
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label>Payment Date *</Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          className={cn(
                            "w-full justify-start text-left font-normal bg-white",
                            !bulkFormData.paymentDate && "text-muted-foreground"
                          )}
                        >
                          <CalendarIcon className="mr-2 h-4 w-4" />
                          {bulkFormData.paymentDate
                            ? format(bulkFormData.paymentDate, "PPP")
                            : <span>Pick a date</span>}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0" align="start">
                        <Calendar
                          mode="single"
                          selected={bulkFormData.paymentDate}
                          onSelect={handlePaymentDateChange}
                          initialFocus
                        />
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>
                <div className="space-y-4">
                  <div>
                    <Label>Payment Proof (Optional)</Label>
                    <div className="mt-1 border-2 border-dashed bg-white rounded-lg p-4 flex flex-col items-center justify-center text-center cursor-pointer hover:bg-gray-50 transition-colors relative h-[100px]">
                      <input
                        type="file"
                        className="absolute inset-0 opacity-0 cursor-pointer"
                        onChange={handleProofChange}
                        accept="image/*,application/pdf"
                      />
                      <Upload className="w-5 h-5 text-gray-400 mb-1" />
                      <span className="text-xs font-medium text-gray-700">
                        {bulkFormData.proof ? bulkFormData.proof.name : "Upload Proof"}
                      </span>
                    </div>
                  </div>
                  <div className="flex justify-between items-center text-lg font-bold pt-2 border-t">
                    <span>Total Paying:</span>
                    <span className="text-green-700">₹ {bulkTotalToPay.toFixed(2)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="mt-4">
            {bulkStep === "invoices" && (
              <Button variant="outline" onClick={handleBackToVendors} className="mr-auto">
                Back to Vendors
              </Button>
            )}
            <Button variant="ghost" onClick={handleCloseBulk}>Cancel</Button>
            {bulkStep === "vendor" ? (
              <Button disabled className="opacity-50">Select a Vendor</Button>
            ) : (
              <Button
                onClick={handleBulkSubmit}
                disabled={isSubmitting || bulkTotalToPay <= 0}
                className="bg-green-600 hover:bg-green-700 min-w-[150px] text-white"
              >
                {isSubmitting
                  ? <Loader2 className="w-4 h-4 animate-spin mr-2" />
                  : <CheckCircle className="w-4 h-4 mr-2" />}
                Pay ₹{bulkTotalToPay.toFixed(2)}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
