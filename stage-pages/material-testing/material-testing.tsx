"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  FileText,
  Loader2,
  Search,
  ClipboardCheck,
  RefreshCw,
  Eye,
  ClipboardList,
  History,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { getFmsTimestamp, cn, formatDateTimeDash, parseSheetDate } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { Badge } from "@/components/ui/badge";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
import MaterialTestingPending from "./material-testing-pending";
import MaterialTestingHistory from "./material-testing-history";

interface SearchableSrnDropdownProps {
  value: string;
  onChange: (val: string) => void;
  options: string[];
  placeholder: string;
}

function SearchableSrnDropdown({ value, onChange, options, placeholder }: SearchableSrnDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSearch(value);
  }, [value]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filteredOptions = options.filter((opt) =>
    opt.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div ref={containerRef} className="relative w-full">
      <input
        type="text"
        className="flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring transition-colors"
        placeholder={placeholder}
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setIsOpen(true);
        }}
        onFocus={() => setIsOpen(true)}
        required
      />
      {isOpen && filteredOptions.length > 0 && (
        <div className="absolute z-50 w-full mt-1 bg-card border border-border rounded-lg shadow-lg max-h-40 overflow-y-auto">
          {filteredOptions.map((opt) => (
            <button
              key={opt}
              type="button"
              className="w-full text-left px-3 py-2 text-xs hover:bg-accent transition-colors focus:bg-accent focus:outline-none"
              onClick={() => {
                onChange(opt);
                setSearch(opt);
                setIsOpen(false);
              }}
            >
              {opt}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const PENDING_COLUMNS = [
  { key: "indentNumber", label: "Indent No." },
  { key: "plan7", label: "Planned" },
  { key: "liftNo", label: "Unit Tracking No." },
  { key: "itemName", label: "Item" },
  { key: "receivedQty", label: "Received Qty" },
  { key: "totalApproved", label: "Approved" },
  { key: "totalRejected", label: "Rejected" },
  { key: "pendingQty", label: "Pending Qty" },
  { key: "damageQty", label: "Damage Qty" },
  { key: "damageReason", label: "Reason" },
  { key: "damageImage", label: "Image" },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNumber", label: "Indent No." },
  { key: "plan7", label: "Planned" },
  { key: "qcDate", label: "Actual" },
  { key: "delay7", label: "Delay" },
  { key: "liftNo", label: "Lift No." },
  { key: "workingCondition", label: "Working Condition" },
  { key: "qcBy", label: "Checked By" },
  { key: "approvedQty", label: "Approved Qty" },
  { key: "checklist", label: "Checklist" },
  { key: "serialNo", label: "Serial-No" },
  { key: "image", label: "Image" },
  { key: "rejectType", label: "Reject Type" },
  { key: "partName", label: "Part-Name" },
  { key: "rejectedQty", label: "Reject Qty" },
  { key: "remarks", label: "Remarks" },
] as const;

const FILE_FIELDS = new Set(["poCopy", "receivedItemImage", "billAttachment", "rejectPhoto", "damageImage"]);
const AMOUNT_FIELDS = new Set(["freightAmount", "advanceAmount", "basicValue", "totalWithTax", "ratePerQty", "paymentAmountHydra", "paymentAmountLabour", "paymentAmountHamali"]);

interface MaterialTestingOptions {
  engineersOptions: string[];
  qcChecklistOptions: string[];
  rejectTypeQcOptions: string[];
}

// Module-scope cache + in-flight dedupe for QC dropdown lists (~0.5 kB, lazy on modal open).
let cachedMtOptions: MaterialTestingOptions | null = null;
let mtOptionsInFlight: Promise<MaterialTestingOptions> | null = null;

async function loadMaterialTestingOptions(): Promise<MaterialTestingOptions> {
  if (cachedMtOptions) return cachedMtOptions;
  if (!mtOptionsInFlight) {
    mtOptionsInFlight = fetch("/api/dropdowns?section=material-testing-options")
      .then((res) => res.json())
      .then((json) => {
        if (!json?.success || !json.data) {
          mtOptionsInFlight = null;
          return { engineersOptions: [], qcChecklistOptions: [], rejectTypeQcOptions: [] };
        }
        cachedMtOptions = {
          engineersOptions: json.data.engineersOptions || [],
          qcChecklistOptions: json.data.qcChecklistOptions || [],
          rejectTypeQcOptions: json.data.rejectTypeQcOptions || [],
        };
        return cachedMtOptions;
      })
      .catch((e) => {
        console.error("Failed to fetch material testing options:", e);
        mtOptionsInFlight = null;
        return { engineersOptions: [], qcChecklistOptions: [], rejectTypeQcOptions: [] };
      });
  }
  return mtOptionsInFlight;
}

export default function MaterialTesting() {
  const { role, records: recordsAccess } = useAuth();
  const [open, setOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<any>(null);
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
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [qcEngineerList, setQcEngineerList] = useState<string[]>([]);
  const [checklistList, setChecklistList] = useState<string[]>([]);
  const [rejectTypeList, setRejectTypeList] = useState<string[]>([]);

  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearch = useDebounce(searchTerm, 400);
  const warehouseOptions = useWarehouseOptions();
  const [locationFilter, setLocationFilter] = useState("All");
  const [filterDialogOpen, setFilterDialogOpen] = useState(false);
  const activeFilterCount = locationFilter !== "All" ? 1 : 0;

  const [historyDialogOpen, setHistoryDialogOpen] = useState(false);
  const [selectedHistoryRecord, setSelectedHistoryRecord] = useState<any>(null);

  const pendingColumnPanel = useColumnVisibility("pfms_material_testing_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_material_testing_cols_history", HISTORY_COLUMNS);
  const columnPanel = activeTab === "pending" ? pendingColumnPanel : historyColumnPanel;
  const visiblePendingColumnsList = useMemo(
    () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
    [pendingColumnPanel.visible]
  );
  const visibleHistoryColumnsList = useMemo(
    () => HISTORY_COLUMNS.filter((c) => historyColumnPanel.visible[c.key] !== false),
    [historyColumnPanel.visible]
  );

  const [formData, setFormData] = useState({
    qcBy: "",
    qcDate: "",
    workingCondition: "",
    approvedQty: "",
    checklistSelected: [] as string[],
    rejectType: "",
    partName: "",
    rejectQty: "",
    rejectPhoto: null as File | null,
    remarks: "",
    srnEntries: [] as { serialNo: number; srn: string; image: File | null }[],
    rejectSrnEntries: [] as { serialNo: number; srn: string; image: File | null }[],
  });

  const [serialNoList, setSerialNoList] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    loadMaterialTestingOptions().then((opts) => {
      if (cancelled) return;
      setQcEngineerList(opts.engineersOptions);
      setChecklistList(opts.qcChecklistOptions);
      setRejectTypeList(opts.rejectTypeQcOptions);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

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
      location: locationFilter,
    });
    if (debouncedSearch) qs.set("search", debouncedSearch);
    if (role) qs.set("role", role);
    if (recordsAccess) qs.set("records", recordsAccess);

    fetch(`/api/material-testing?${qs.toString()}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) {
          toast.error(json.error || "Failed to load testing records");
          return;
        }
        if (activeTab === "pending") setPendingRows(json.data || []);
        else setHistoryRows(json.data || []);
        setPendingCount(json.pendingCount || 0);
        setHistoryCount(json.historyCount || 0);
      })
      .catch((e) => {
        if (e.name !== "AbortError") {
          console.error("Fetch error Material Testing:", e);
          toast.error("Failed to load data");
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
    role,
    recordsAccess,
    refreshNonce,
  ]);

  const refreshData = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  const fetchSerialsForRecord = useCallback(async (liftNo: string) => {
    try {
      const res = await fetch(`/api/serial-generation?liftNo=${encodeURIComponent(liftNo)}`);
      const json = await res.json();
      if (json.success) {
        setSerialNoList(json.serials || []);
      }
    } catch (e) {
      console.error("Failed to fetch serial numbers", e);
    }
  }, []);

  const handleOpenForm = useCallback((record: any) => {
    setSelectedRecord(record);
    setFormData({
      qcBy: "",
      qcDate: getFmsTimestamp().split(" ")[0],
      workingCondition: "",
      approvedQty: "",
      checklistSelected: [],
      rejectType: "",
      partName: "",
      rejectQty: "",
      rejectPhoto: null,
      remarks: "",
      srnEntries: [],
      rejectSrnEntries: [],
    });
    setSerialNoList([]);
    setOpen(true);

    fetchSerialsForRecord(record.data.liftNo);
  }, [fetchSerialsForRecord]);

  const isFormValid = useMemo(() => {
    if (!formData.qcDate || !formData.workingCondition) return false;
    const isPassed =
      formData.workingCondition === "Passed" ||
      formData.workingCondition === "Passed but Concern" ||
      formData.workingCondition === "Passed but quality concern";
    if (isPassed) {
      return !!(
        formData.qcBy &&
        formData.approvedQty &&
        parseInt(formData.approvedQty) > 0 &&
        formData.checklistSelected.length > 0 &&
        formData.srnEntries.length > 0 &&
        formData.srnEntries.every((e) => e.srn.trim() !== "")
      );
    } else if (formData.workingCondition === "Rejected") {
      return !!(
        formData.rejectType &&
        formData.partName &&
        formData.rejectQty &&
        parseInt(formData.rejectQty) > 0 &&
        formData.rejectSrnEntries.length > 0 &&
        formData.rejectSrnEntries.every((e) => e.srn.trim() !== "")
      );
    }
    return false;
  }, [formData]);

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecord) return;

    setIsSubmitting(true);
    try {
      const isPassed =
        formData.workingCondition === "Passed" ||
        formData.workingCondition === "Passed but Concern" ||
        formData.workingCondition === "Passed but quality concern";

      const uploadFile = async (file: File) => {
        const formDataUpload = new FormData();
        formDataUpload.append("file", file);
        const uploadRes = await fetch("/api/upload-supabase", {
          method: "POST",
          body: formDataUpload,
        });
        const uploadJson = await uploadRes.json();
        if (!uploadJson.success) throw new Error(uploadJson.error || "Failed to upload file");
        return uploadJson.url;
      };

      let serialNosStrList: string[] = [];
      let imageUrlsStrList: string[] = [];

      const entries = isPassed
        ? formData.srnEntries
        : formData.workingCondition === "Rejected"
          ? formData.rejectSrnEntries
          : [];

      if (entries.length > 0) {
        const srnData = await Promise.all(
          entries.map(async (entry) => {
            let imageUrl = "";
            if (entry.image instanceof File) {
              imageUrl = await uploadFile(entry.image);
            }
            return { srn: entry.srn, image: imageUrl };
          })
        );
        serialNosStrList = srnData.map((d) => d.srn).filter(Boolean);
        imageUrlsStrList = srnData.map((d) => d.image).filter(Boolean);
      }

      const payload = {
        liftNo: selectedRecord.data.liftNo,
        qcBy: formData.qcBy,
        qcDate: formData.qcDate,
        workingCondition: formData.workingCondition,
        remarks: formData.remarks,
        approvedQty: isPassed ? parseFloat(formData.approvedQty) || 0 : 0,
        rejectedQty: formData.workingCondition === "Rejected" ? parseFloat(formData.rejectQty) || 0 : 0,
        checklistSelected: isPassed ? formData.checklistSelected : [],
        serialNumbers: serialNosStrList,
        images: imageUrlsStrList,
        rejectType: formData.workingCondition === "Rejected" ? formData.rejectType : "",
        partName: formData.workingCondition === "Rejected" ? formData.partName : "",
      };

      const res = await fetch("/api/material-testing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Request failed with status ${res.status}`);
      }

      invalidateSidebarCounts();
      toast.success("Quality Check recorded successfully.");
      setOpen(false);
      refreshData();
    } catch (error: any) {
      toast.error(error.message || "Submission failed");
    } finally {
      setIsSubmitting(false);
    }
  }, [selectedRecord, formData, refreshData]);

  const safeValue = useCallback((record: any, key: string) => {
    try {
      const data = record?.data || record;
      if (!data) return "-";

      if (FILE_FIELDS.has(key)) {
        const url = data[key];
        if (!url || String(url).trim() === "" || url === "-") return "-";
        return (
          <a href={String(url)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-sidebar-primary hover:underline justify-center">
            <FileText className="w-3.5 h-3.5" />
            <span className="truncate max-w-20">View</span>
          </a>
        );
      }

      if (key === "qcStatus") {
        const status = data.qcStatus;
        if (!status || status === "-" || status === "") return "-";
        return status.charAt(0).toUpperCase() + status.slice(1);
      }

      if (key === "workingCondition") {
        const cond = data.workingCondition;
        if (!cond || cond === "-" || cond === "") return "-";
        if (cond === "yes" || cond === "Passed") return "Passed";
        if (cond === "no" || cond === "Rejected") return "Rejected";
        if (cond === "passed_concern" || cond === "Passed but Concern" || cond === "Passed but quality concern") return "Passed but quality concern";
        return cond.charAt(0).toUpperCase() + cond.slice(1);
      }

      if (key === "checklist" || key === "serialNo" || key === "image") {
        const val = data[key];
        if (!val || String(val).trim() === "" || val === "-") return "-";
        return (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-sidebar-primary hover:bg-accent transition-colors"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedHistoryRecord(record);
              setHistoryDialogOpen(true);
            }}
          >
            <Eye className="w-4 h-4" />
          </Button>
        );
      }

      if (AMOUNT_FIELDS.has(key)) {
        const amount = data[key];
        return amount && amount !== "-" && amount !== "" ? `₹${amount}` : "-";
      }

      if (key === "delay7" || key === "delay") {
        const pStr = data.plan7 || data.plannedMaterialTesting || data.plannedDate || data.planned7 || data.planned;
        const aStr = data.qcDate || data.actual7 || data.timestamp || data.actualDate || data.actual;
        const pDate = parseSheetDate(pStr);
        const aDate = parseSheetDate(aStr);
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

      const val = data[key];
      const lowKey = key.toLowerCase();
      if (lowKey.includes("date") || lowKey.includes("plan") || lowKey.includes("actual")) {
        return formatDateTimeDash(val);
      }

      if (val === undefined || val === null || String(val).trim() === "") return "-";
      return String(val);
    } catch {
      return "-";
    }
  }, []);

  return (
    <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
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
                placeholder="Search Indent, Lift, Item, Vendor, PO..."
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

            <Button
              variant="outline"
              size="icon"
              onClick={refreshData}
              disabled={isLoading}
              aria-label="Refresh"
              className="h-9 w-9 shrink-0 bg-card border-input"
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} />
            </Button>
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
                  <label className="text-sm font-semibold text-foreground">Location</label>
                  <Select value={locationFilter} onValueChange={setLocationFilter}>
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
                <Button type="button" variant="ghost" size="sm" onClick={() => setLocationFilter("All")}>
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
            <MaterialTestingPending
              pending={pendingRows}
              handleOpenForm={handleOpenForm}
              visibleColumns={visiblePendingColumnsList}
              safeValue={safeValue}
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
            <MaterialTestingHistory
              history={historyRows}
              visibleColumns={visibleHistoryColumnsList}
              safeValue={safeValue}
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

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg max-h-[92vh] flex flex-col p-0 overflow-hidden rounded-xl bg-card border border-border">
          <DialogHeader className="p-4 sm:p-6 bg-muted/40 border-b border-border shrink-0">
            <DialogTitle className="text-lg sm:text-xl font-bold flex items-center gap-2 text-foreground">
              <ClipboardCheck className="w-5 h-5 text-sidebar-primary" />
              Quality Control Inspection
            </DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
            <div className="bg-sidebar-primary/10 p-4 rounded-lg border border-border grid grid-cols-2 gap-4">
              <div>
                <dt className="text-[10px] font-bold text-sidebar-primary uppercase tracking-wider">Indent No.</dt>
                <dd className="text-sm font-semibold text-foreground">{selectedRecord?.data?.indentNumber || "-"}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold text-sidebar-primary uppercase tracking-wider">Vendor</dt>
                <dd className="text-sm font-semibold text-foreground truncate">{selectedRecord?.data?.vendorName || "-"}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold text-sidebar-primary uppercase tracking-wider">Item</dt>
                <dd className="text-sm font-semibold text-foreground truncate">{selectedRecord?.data?.itemName || "-"}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold text-sidebar-primary uppercase tracking-wider">Received Qty</dt>
                <dd className="text-sm font-semibold text-foreground">{selectedRecord?.data?.receivedQty || "0"} units</dd>
              </div>
            </div>

            <form onSubmit={handleSubmit} id="qc-form" className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-foreground">Machine Working Condition *</Label>
                  <Select
                    value={formData.workingCondition}
                    onValueChange={(v) =>
                      setFormData({
                        ...formData,
                        workingCondition: v,
                        approvedQty: v === "Rejected" ? "" : formData.approvedQty,
                        checklistSelected: v === "Rejected" ? [] : formData.checklistSelected,
                        srnEntries: v === "Rejected" ? [] : formData.srnEntries,
                        rejectType: v === "Passed" || v === "Passed but Concern" || v === "Passed but quality concern" ? "" : formData.rejectType,
                        partName: v === "Passed" || v === "Passed but Concern" || v === "Passed but quality concern" ? "" : formData.partName,
                        rejectQty: v === "Passed" || v === "Passed but Concern" || v === "Passed but quality concern" ? "" : formData.rejectQty,
                        rejectSrnEntries: v === "Passed" || v === "Passed but Concern" || v === "Passed but quality concern" ? [] : formData.rejectSrnEntries,
                      })
                    }
                  >
                    <SelectTrigger className="bg-card border-input h-10">
                      <SelectValue placeholder="Select Option" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Passed">Passed</SelectItem>
                      <SelectItem value="Rejected">Rejected</SelectItem>
                      <SelectItem value="Passed but quality concern">Passed but quality concern</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-bold text-foreground">QC Date *</Label>
                  <Input
                    type="date"
                    className="bg-card border-input h-10"
                    value={formData.qcDate}
                    onChange={(e) => setFormData({ ...formData, qcDate: e.target.value })}
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-bold text-foreground">Checked By</Label>
                  <Select value={formData.qcBy} onValueChange={(v) => setFormData({ ...formData, qcBy: v })}>
                    <SelectTrigger className="bg-card border-input h-10">
                      <SelectValue placeholder="Select engineer" />
                    </SelectTrigger>
                    <SelectContent>
                      {qcEngineerList.map((n) => (
                        <SelectItem key={n} value={n}>{n}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {(formData.workingCondition === "Passed" || formData.workingCondition === "Passed but Concern" || formData.workingCondition === "Passed but quality concern") && (
                  <>
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-foreground">Approved Qty *</Label>
                      <Input
                        type="number"
                        min="1"
                        max={selectedRecord?.data?.pendingQty || 999}
                        className="bg-card border-input h-10"
                        placeholder={`Pending: ${selectedRecord?.data?.pendingQty || "0"}`}
                        value={formData.approvedQty}
                        onChange={(e) => {
                          const qty = parseInt(e.target.value) || 0;
                          const maxQty = parseInt(selectedRecord?.data?.pendingQty) || 999;
                          const validQty = Math.min(Math.max(0, qty), maxQty);
                          const newEntries = Array.from({ length: validQty }, (_, i) => ({
                            serialNo: i + 1,
                            srn: formData.srnEntries[i]?.srn || "",
                            image: formData.srnEntries[i]?.image || null,
                          }));
                          setFormData({ ...formData, approvedQty: String(validQty), srnEntries: newEntries });
                        }}
                        required
                      />
                    </div>

                    <div className="space-y-2 col-span-full">
                      <Label className="text-xs font-bold text-foreground">Checklist *</Label>
                      <div className="grid grid-cols-1 gap-3 bg-muted/40 p-4 rounded-xl border border-border max-h-[160px] overflow-y-auto">
                        {checklistList.map((item) => {
                          const isChecked = formData.checklistSelected.includes(item);
                          return (
                            <div key={item} className="flex items-start space-x-3 py-1">
                              <input
                                type="checkbox"
                                id={`checklist-${item}`}
                                className="mt-1 h-4 w-4 rounded border-input text-sidebar-primary focus:ring-ring cursor-pointer"
                                checked={isChecked}
                                onChange={() => {
                                  setFormData((prev) => {
                                    const list = prev.checklistSelected.includes(item)
                                      ? prev.checklistSelected.filter((i) => i !== item)
                                      : [...prev.checklistSelected, item];
                                    return { ...prev, checklistSelected: list };
                                  });
                                }}
                              />
                              <Label htmlFor={`checklist-${item}`} className="text-xs font-medium text-foreground cursor-pointer leading-normal">
                                {item}
                              </Label>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}

                {formData.workingCondition === "Rejected" && (
                  <>
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-foreground">Reject Type *</Label>
                      <Select value={formData.rejectType} onValueChange={(v) => setFormData({ ...formData, rejectType: v })}>
                        <SelectTrigger className="bg-card border-input h-10">
                          <SelectValue placeholder="Select type" />
                        </SelectTrigger>
                        <SelectContent>
                          {rejectTypeList.map((r) => (
                            <SelectItem key={r} value={r}>{r}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-foreground">Part-Name *</Label>
                      <Input
                        type="text"
                        placeholder="Enter part name"
                        className="bg-card border-input h-10"
                        value={formData.partName}
                        onChange={(e) => setFormData({ ...formData, partName: e.target.value })}
                        required
                      />
                    </div>

                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-foreground">Reject Qty *</Label>
                      <Input
                        type="number"
                        min="1"
                        max={selectedRecord?.data?.pendingQty || 999}
                        className="bg-card border-input h-10"
                        placeholder={`Pending: ${selectedRecord?.data?.pendingQty || "0"}`}
                        value={formData.rejectQty}
                        onChange={(e) => {
                          const qty = parseInt(e.target.value) || 0;
                          const maxQty = parseInt(selectedRecord?.data?.pendingQty) || 999;
                          const validQty = Math.min(Math.max(0, qty), maxQty);
                          const newEntries = Array.from({ length: validQty }, (_, i) => ({
                            serialNo: i + 1,
                            srn: formData.rejectSrnEntries[i]?.srn || "",
                            image: formData.rejectSrnEntries[i]?.image || null,
                          }));
                          setFormData({ ...formData, rejectQty: String(validQty), rejectSrnEntries: newEntries });
                        }}
                        required
                      />
                    </div>
                  </>
                )}
              </div>

              {(formData.workingCondition === "Passed" || formData.workingCondition === "Passed but Concern" || formData.workingCondition === "Passed but quality concern") && formData.srnEntries.length > 0 && (
                <div className="bg-muted/30 border border-border rounded-xl overflow-hidden">
                  <div className="px-4 py-3 bg-muted border-b border-border flex items-center justify-between">
                    <h3 className="text-sm font-bold text-foreground">Approved-Qty with S No. and Img</h3>
                    <span className="text-xs bg-card text-muted-foreground px-2 py-0.5 rounded-full border border-border font-medium">
                      {formData.srnEntries.length} Items Pending
                    </span>
                  </div>
                  <div className="p-3 sm:p-4 space-y-3 max-h-[300px] overflow-y-auto">
                    {formData.srnEntries.map((entry, idx) => (
                      <div key={entry.serialNo} className="grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-3 items-center bg-card p-3 rounded-lg border border-border">
                        <div className="sm:col-span-1 text-xs font-bold text-muted-foreground">#{entry.serialNo}</div>
                        <div className="sm:col-span-5 relative">
                          <SearchableSrnDropdown
                            value={entry.srn}
                            onChange={(val) => {
                              const updated = [...formData.srnEntries];
                              updated[idx] = { ...updated[idx], srn: val };
                              setFormData({ ...formData, srnEntries: updated });
                            }}
                            options={serialNoList}
                            placeholder="Select/Search SRN"
                          />
                        </div>
                        <div className="sm:col-span-6 flex items-center gap-2">
                          <div className="flex-1 min-w-0">
                            <input
                              type="file"
                              accept="image/*"
                              id={`srn-image-${idx}`}
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0] || null;
                                const updated = [...formData.srnEntries];
                                updated[idx] = { ...updated[idx], image: file };
                                setFormData({ ...formData, srnEntries: updated });
                              }}
                            />
                            <label
                              htmlFor={`srn-image-${idx}`}
                              className={cn(
                                "flex items-center justify-center gap-2 px-3 py-1.5 border rounded-lg cursor-pointer transition-all h-9 text-xs font-medium",
                                entry.image
                                  ? "bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                                  : "bg-card border-input text-foreground hover:bg-accent"
                              )}
                            >
                              {entry.image ? (
                                <>
                                  <FileText className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate max-w-[120px]">{entry.image.name}</span>
                                </>
                              ) : (
                                "Attach Photo"
                              )}
                            </label>
                          </div>
                          {entry.image && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-red-500 hover:bg-red-50"
                              onClick={() => {
                                const updated = [...formData.srnEntries];
                                updated[idx] = { ...updated[idx], image: null };
                                setFormData({ ...formData, srnEntries: updated });
                              }}
                            >
                              ✕
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {formData.workingCondition === "Rejected" && formData.rejectSrnEntries.length > 0 && (
                <div className="bg-red-50/30 border border-red-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 bg-red-50/80 border-b border-red-100 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-red-800">Rejected-Qty with S No. and Img</h3>
                    <span className="text-xs bg-card text-red-600 px-2 py-0.5 rounded-full border border-red-200 font-medium">
                      {formData.rejectSrnEntries.length} Items Pending
                    </span>
                  </div>
                  <div className="p-3 sm:p-4 space-y-3 max-h-[300px] overflow-y-auto">
                    {formData.rejectSrnEntries.map((entry, idx) => (
                      <div key={entry.serialNo} className="grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-3 items-center bg-card p-3 rounded-lg border border-border">
                        <div className="sm:col-span-1 text-xs font-bold text-muted-foreground">#{entry.serialNo}</div>
                        <div className="sm:col-span-5 relative">
                          <SearchableSrnDropdown
                            value={entry.srn}
                            onChange={(val) => {
                              const updated = [...formData.rejectSrnEntries];
                              updated[idx] = { ...updated[idx], srn: val };
                              setFormData({ ...formData, rejectSrnEntries: updated });
                            }}
                            options={serialNoList}
                            placeholder="Select/Search SRN"
                          />
                        </div>
                        <div className="sm:col-span-6 flex items-center gap-2">
                          <div className="flex-1 min-w-0">
                            <input
                              type="file"
                              accept="image/*"
                              id={`reject-srn-image-${idx}`}
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0] || null;
                                const updated = [...formData.rejectSrnEntries];
                                updated[idx] = { ...updated[idx], image: file };
                                setFormData({ ...formData, rejectSrnEntries: updated });
                              }}
                            />
                            <label
                              htmlFor={`reject-srn-image-${idx}`}
                              className={cn(
                                "flex items-center justify-center gap-2 px-3 py-1.5 border rounded-lg cursor-pointer transition-all h-9 text-xs font-medium",
                                entry.image
                                  ? "bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                                  : "bg-card border-input text-foreground hover:bg-accent"
                              )}
                            >
                              {entry.image ? (
                                <>
                                  <FileText className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate max-w-[120px]">{entry.image.name}</span>
                                </>
                              ) : (
                                "Attach Photo"
                              )}
                            </label>
                          </div>
                          {entry.image && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-red-500 hover:bg-red-50"
                              onClick={() => {
                                const updated = [...formData.rejectSrnEntries];
                                updated[idx] = { ...updated[idx], image: null };
                                setFormData({ ...formData, rejectSrnEntries: updated });
                              }}
                            >
                              ✕
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <Label className="text-xs font-bold text-foreground">
                  {formData.workingCondition === "Passed but Concern" || formData.workingCondition === "Passed but quality concern" ? "Concern Issue" : "Remarks"}
                </Label>
                <textarea
                  className="w-full px-4 py-3 bg-card border border-input rounded-xl resize-none text-sm focus:outline-none focus:ring-1 focus:ring-ring h-24"
                  rows={3}
                  placeholder={formData.workingCondition === "Passed but Concern" || formData.workingCondition === "Passed but quality concern" ? "Concern Issue..." : "Remarks..."}
                  value={formData.remarks}
                  onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                />
              </div>
            </form>
          </div>

          <DialogFooter className="p-4 sm:p-5 bg-muted/40 border-t border-border flex items-center justify-between sm:justify-between w-full shrink-0 gap-2">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={!isFormValid || isSubmitting}
              form="qc-form"
              className="bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-semibold px-6"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Uploading Assets...
                </>
              ) : (
                "Finalize Quality Report"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={historyDialogOpen} onOpenChange={setHistoryDialogOpen}>
        <DialogContent className="w-[95vw] sm:max-w-md max-h-[85vh] flex flex-col p-0 overflow-hidden rounded-xl bg-card border border-border">
          <DialogHeader className="p-4 sm:p-6 bg-muted/40 border-b border-border shrink-0">
            <DialogTitle className="text-lg font-bold flex items-center gap-2 text-foreground">
              <ClipboardCheck className="w-5 h-5 text-sidebar-primary" />
              Inspection Details
            </DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
            <div className="grid grid-cols-2 gap-4 bg-muted/40 p-4 rounded-xl border border-border">
              <div>
                <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Indent No</span>
                <span className="text-xs font-bold text-foreground">{selectedHistoryRecord?.data?.indentNumber || "-"}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Lift No</span>
                <span className="text-xs font-bold text-foreground">{selectedHistoryRecord?.data?.liftNo || "-"}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">QC Date</span>
                <span className="text-xs font-medium text-foreground">{formatDateTimeDash(selectedHistoryRecord?.data?.qcDate)}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Checked By</span>
                <span className="text-xs font-medium text-foreground">{selectedHistoryRecord?.data?.qcBy || "-"}</span>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">QC Checklist</h4>
              {selectedHistoryRecord?.data?.checklist && selectedHistoryRecord.data.checklist !== "-" ? (
                <div className="flex flex-wrap gap-1.5">
                  {selectedHistoryRecord.data.checklist.split(",").map((item: string, i: number) => (
                    <span key={i} className="text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-1 rounded-full">
                      ✓ {item.trim()}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="text-xs text-muted-foreground italic">No checklist recorded</span>
              )}
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Serial Numbers & Photos</h4>
              <div className="space-y-2 max-h-[250px] overflow-y-auto pr-1">
                {selectedHistoryRecord?.data?.serialNo && selectedHistoryRecord.data.serialNo !== "-" ? (
                  (() => {
                    const serials = String(selectedHistoryRecord.data.serialNo).split(",").map((s) => s.trim()).filter(Boolean);
                    const images =
                      selectedHistoryRecord?.data?.image && selectedHistoryRecord.data.image !== "-"
                        ? String(selectedHistoryRecord.data.image).split(",").map((i) => i.trim()).filter(Boolean)
                        : [];
                    return serials.map((serial, idx) => {
                      const imageUrl = images[idx] || "";
                      return (
                        <div key={idx} className="flex items-center justify-between p-2.5 bg-muted/40 border border-border rounded-lg">
                          <span className="text-xs font-semibold text-muted-foreground">#{idx + 1}</span>
                          {imageUrl ? (
                            <a
                              href={imageUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs font-semibold text-sidebar-primary hover:underline flex items-center gap-1.5 bg-card px-2.5 py-1 rounded border border-border"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              {serial}
                            </a>
                          ) : (
                            <span className="text-xs text-foreground font-medium bg-card px-2.5 py-1 rounded border border-border">
                              {serial}
                            </span>
                          )}
                        </div>
                      );
                    });
                  })()
                ) : (
                  <span className="text-xs text-muted-foreground italic">No serial numbers recorded</span>
                )}
              </div>
            </div>
          </div>

          <DialogFooter className="p-4 bg-muted/40 border-t border-border flex justify-end shrink-0">
            <Button variant="outline" onClick={() => setHistoryDialogOpen(false)} className="px-5 text-xs">
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
