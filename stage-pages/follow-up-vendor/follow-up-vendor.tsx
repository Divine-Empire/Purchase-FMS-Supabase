"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import {
  FileText,
  Upload,
  X,
  Loader2,
  ClipboardList,
  History,
  Search,
  Download,
  SlidersHorizontal,
  Check,
  ChevronsUpDown,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn, formatDateTimeDash } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import BackgroundSyncBanner from "@/components/background-sync-banner";
import FollowUpVendorPending, { FollowUpPoGroup } from "./follow-up-vendor-pending";
import FollowUpVendorHistory from "./follow-up-vendor-history";

interface LiftingEntry {
  liftNumber: string;
  liftingQty: string;
  transporterName: string;
  vehicleNumber: string;
  contactNumber: string;
  lrNumber: string;
  biltyCopy: File | null;
  dispatchDate: string;
  freightAmount: string;
  advanceAmount: string;
  paymentDate: string;
  paymentStatus?: string;
  expectedDeliveryDate?: string;
}

interface RecordLifting {
  recordId: string;
  status: string;
  followUpDate?: string;
  remarks?: string;
  quantity?: number | string;
  pendingLifted?: number | string;
  liftingData: LiftingEntry;
  indentNumber: string;
  itemName?: string;
  approvedQty?: number | string;
  vendorName?: string;
}

const PENDING_COLUMNS = [
  { key: "indentNumber", label: "Indent No." },
  { key: "planned5", label: "Planned" },
  { key: "itemName", label: "Item" },
  { key: "quantity", label: "Qty" },
  { key: "totalLifted", label: "Total Dispatch Qty" },
  { key: "pendingLifted", label: "Pending Dispatch Qty" },
  { key: "estimatedDate", label: "Estimated Date" },
  { key: "remarksFollowUp", label: "Remark" },
  { key: "vendor", label: "Vendor" },
  { key: "rate", label: "Rate" },
  { key: "terms", label: "Terms" },
  { key: "delivery", label: "Delivery Date" },
  { key: "warranty", label: "Warranty" },
  { key: "warrantyAttach", label: "Warranty Attach" },
  { key: "approvedBy", label: "Approved By" },
  { key: "poNumber", label: "PO Number" },
  { key: "basicValue", label: "Basic Value" },
  { key: "totalWithTax", label: "Total w/Tax" },
  { key: "poCopy", label: "PO Copy" },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNumber", label: "Indent No." },
  { key: "planned5", label: "Planned" },
  { key: "actual5", label: "Actual" },
  { key: "delay", label: "Delay" },
  { key: "liftNo", label: "Lift No." },
  { key: "vendorName", label: "Vendor" },
  { key: "poNumber", label: "PO No." },
  { key: "nextFollowUpDate", label: "Follow-Up Date" },
  { key: "remarks", label: "Remarks" },
  { key: "itemName", label: "Item" },
  { key: "liftingQty", label: "Qty Lifted" },
  { key: "transporterName", label: "Transporter" },
  { key: "vehicleNo", label: "Vehicle" },
  { key: "contactNo", label: "Contact" },
  { key: "lrNo", label: "LR No" },
  { key: "dispatchDate", label: "Dispatch Date" },
  { key: "freightAmount", label: "Freight" },
  { key: "advanceAmount", label: "Advance" },
  { key: "paymentDate", label: "Payment Date" },
  { key: "paymentStatus", label: "Status" },
  { key: "biltyCopy", label: "Bilty" },
] as const;

// Module-scope cache + in-flight dedupe for the lean transporter list (~300 B).
let cachedTransporters: string[] | null = null;
let transportersInFlight: Promise<string[]> | null = null;

async function loadTransporterOptions(): Promise<string[]> {
  if (cachedTransporters) return cachedTransporters;
  if (!transportersInFlight) {
    transportersInFlight = fetch("/api/dropdowns?section=follow-up-options")
      .then((res) => res.json())
      .then((json) => {
        if (!json?.success || !json.data) {
          transportersInFlight = null;
          return [];
        }
        const list: string[] = json.data.transporterOptions || [];
        cachedTransporters = list;
        return list;
      })
      .catch((e) => {
        console.error("Error fetching transporter options:", e);
        transportersInFlight = null;
        return [];
      });
  }
  return transportersInFlight;
}

const formatDateDash = (date: any) => formatDateTimeDash(date);

const TransporterCombobox = ({
  value,
  onChange,
  options,
  onCreate,
}: {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  onCreate?: (value: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn("w-full justify-between bg-white border-green-200 font-normal", !value && "text-muted-foreground")}
        >
          <span className="truncate">{value || "Select transporter..."}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command>
          <CommandInput
            placeholder="Search transporter..."
            value={query}
            onValueChange={setQuery}
          />
          {/* shortcut: stopPropagation keeps mouse-wheel scroll working inside Radix Dialogs. */}
          <CommandList
            className="max-h-[250px] overflow-y-auto"
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            <CommandEmpty>
              <div className="p-2">
                <p className="text-sm text-muted-foreground pb-2">No transporter found.</p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="w-full h-8"
                  disabled={isCreating}
                  onClick={async () => {
                    const newValue = query.trim();
                    if (!newValue) return;
                    setIsCreating(true);
                    try {
                      const res = await fetch("/api/dropdowns", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "addDropdownOption",
                          column: "Transporter",
                          value: newValue,
                        }),
                      });
                      const json = await res.json();
                      if (!json.success) {
                        toast.error(json.error || "Failed to create transporter");
                        return;
                      }
                      if (cachedTransporters && !cachedTransporters.includes(newValue)) {
                        cachedTransporters = [...cachedTransporters, newValue];
                      }
                      onCreate?.(newValue);
                      onChange(newValue);
                      setOpen(false);
                    } catch (err) {
                      console.error("Error creating transporter:", err);
                      toast.error("Failed to create transporter");
                    } finally {
                      setIsCreating(false);
                    }
                  }}
                >
                  {isCreating ? "Creating..." : `Create "${query}"`}
                </Button>
              </div>
            </CommandEmpty>
            <CommandGroup>
              {options.map((option) => (
                <CommandItem
                  key={option}
                  value={option}
                  onSelect={(currentValue) => {
                    onChange(currentValue);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={cn(
                      "mr-2 h-4 w-4 shrink-0",
                      value === option ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <span className="truncate">{option}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};

const emptyLiftingData = (dispatchDate = ""): LiftingEntry => ({
  liftNumber: "",
  liftingQty: "",
  transporterName: "",
  vehicleNumber: "",
  contactNumber: "",
  lrNumber: "",
  biltyCopy: null,
  dispatchDate,
  expectedDeliveryDate: "",
  freightAmount: "",
  advanceAmount: "",
  paymentDate: "",
  paymentStatus: "",
});

export default function Stage6() {
  const { role, records: recordsAccess } = useAuth();
  const isAdmin = role?.toUpperCase() === "ADMIN";
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");

  // Admin-only History edit modal
  const [openEditModal, setOpenEditModal] = useState(false);
  const [editingLiftRow, setEditingLiftRow] = useState<any>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editFormData, setEditFormData] = useState({
    liftingQty: "", lrNo: "", biltyCopy: null as File | string | null, paymentStatus: "",
  });

  // selectedRecordsMap holds full row objects so multi-select survives pagination.
  const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>([]);
  const [selectedRecordsMap, setSelectedRecordsMap] = useState<Map<string, any>>(new Map());
  const [bulkFormData, setBulkFormData] = useState<RecordLifting[]>([]);

  const [pendingPoGroups, setPendingPoGroups] = useState<FollowUpPoGroup[]>([]);
  const [historyRows, setHistoryRows] = useState<any[]>([]);
  const [pendingPoCount, setPendingPoCount] = useState(0);
  const [historyCount, setHistoryCount] = useState(0);
  const [pendingPage, setPendingPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [pendingPageSize, setPendingPageSize] = useState(25);
  const [historyPageSize, setHistoryPageSize] = useState(25);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearch = useDebounce(searchTerm, 400);
  const [indentFilter, setIndentFilter] = useState<"no_filter" | "increasing" | "decreasing">("no_filter");
  const warehouseOptions = useWarehouseOptions();
  const [locationFilter, setLocationFilter] = useState("All");
  const [filterDialogOpen, setFilterDialogOpen] = useState(false);
  const activeFilterCount = (indentFilter !== "no_filter" ? 1 : 0) + (locationFilter !== "All" ? 1 : 0);

  // Unified form mode state
  const [isUnifiedMode, setIsUnifiedMode] = useState(false);
  const [commonVendorPO, setCommonVendorPO] = useState<{ vendor: string; poNumber: string } | null>(null);
  const [vendorPOMismatchError, setVendorPOMismatchError] = useState<string | null>(null);
  const [unifiedFormData, setUnifiedFormData] = useState<{
    status: string;
    followUpDate: string;
    remarks: string;
    liftingData: LiftingEntry;
  } | null>(null);
  const [unifiedLiftingQtys, setUnifiedLiftingQtys] = useState<Record<string, string>>({});
  const [processMode, setProcessMode] = useState<"follow-up" | "lift-material">("lift-material");

  const [transporterList, setTransporterList] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    loadTransporterOptions().then((list) => {
      if (!cancelled) setTransporterList(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reset pagination when search or filters change.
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
    fetch(`/api/follow-up-vendor?${qs}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) {
          toast.error(json.error || "Failed to fetch Follow-Up Vendor data");
          return;
        }
        if (activeTab === "pending") setPendingPoGroups(json.data || []);
        else setHistoryRows(json.data || []);
        setPendingPoCount(json.pendingPoCount || 0);
        setHistoryCount(json.historyCount || 0);
      })
      .catch((e) => {
        if (e.name !== "AbortError") {
          console.error("Error fetching data:", e);
          toast.error("Failed to fetch data from database");
        }
      })
      .finally(() => setIsLoading(false));
    return () => controller.abort();
  }, [activeTab, pendingPage, historyPage, pendingPageSize, historyPageSize, debouncedSearch, locationFilter, indentFilter, role, recordsAccess, refreshNonce]);

  const fetchData = async () => {
    setRefreshNonce((n) => n + 1);
  };

  // Column show/hide, persisted per tab (see STAGE_UI_PERFORMANCE_PATTERN.md).
  const pendingColumnPanel = useColumnVisibility("pfms_follow_up_vendor_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_follow_up_vendor_cols_history", HISTORY_COLUMNS);
  const columnPanel = activeTab === "pending" ? pendingColumnPanel : historyColumnPanel;
  const visiblePendingColumnsList = useMemo(
    () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
    [pendingColumnPanel.visible]
  );
  const visibleHistoryColumnsList = useMemo(
    () => HISTORY_COLUMNS.filter((c) => historyColumnPanel.visible[c.key] !== false),
    [historyColumnPanel.visible]
  );

  // ---- Admin: edit a completed lift History record ----
  const handleOpenEditHistory = (row: any) => {
    setEditingLiftRow(row);
    setEditFormData({
      liftingQty: row.liftingQty ?? "",
      lrNo: row.lrNo || "",
      biltyCopy: row.biltyCopy || null,
      paymentStatus: row.paymentStatus || "",
    });
    setOpenEditModal(true);
  };

  const handleSaveEditHistory = async () => {
    if (!editingLiftRow) return;
    setIsSavingEdit(true);
    try {
      let biltyCopyUrl: string | null = typeof editFormData.biltyCopy === "string" ? editFormData.biltyCopy : null;
      if (editFormData.biltyCopy instanceof File) {
        const fileData = new FormData();
        fileData.append("file", editFormData.biltyCopy);
        const uploadRes = await fetch("/api/upload-supabase", { method: "POST", body: fileData });
        const uploadJson = await uploadRes.json();
        if (!uploadJson.success) throw new Error(uploadJson.error || "Bilty Copy upload failed");
        biltyCopyUrl = uploadJson.url;
      }

      const res = await fetch("/api/follow-up-vendor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "editHistory",
          liftNo: editingLiftRow.liftNo,
          liftingQty: editFormData.liftingQty,
          lrNo: editFormData.lrNo,
          biltyCopy: biltyCopyUrl,
          paymentStatus: editFormData.paymentStatus,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to save changes");

      invalidateSidebarCounts();
      toast.success("Lift record updated");
      setOpenEditModal(false);
      setEditingLiftRow(null);
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || "Failed to save changes");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const getVendorData = (record: any) => ({
    name: record?.data?.finalVendorName || "-",
    rate: record?.data?.vendor1Rate,
    terms: record?.data?.vendor1Terms,
    delivery: record?.data?.vendor1DeliveryDate,
    warrantyType: record?.data?.vendor1WarrantyType,
    attachment: record?.data?.vendor1Attachment,
    approvedBy: record?.data?.approvedBy || "Auto-Approved",
    poNumber: record?.data?.poNumber || "-",
    basicValue: record?.data?.basicValue ?? "",
    totalWithTax: record?.data?.totalWithTax ?? "",
    poCopy: record?.data?.poCopy,
  });

  const checkVendorPOMatch = (records: any[]): { isMatched: boolean; vendor: string; poNumber: string } => {
    if (records.length === 0) return { isMatched: false, vendor: "", poNumber: "" };
    const first = getVendorData(records[0]);
    const firstVendor = first.name || "";
    const firstPO = first.poNumber || "";
    for (let i = 1; i < records.length; i++) {
      const curr = getVendorData(records[i]);
      if ((curr.name || "") !== firstVendor || (curr.poNumber || "") !== firstPO) {
        return { isMatched: false, vendor: "", poNumber: "" };
      }
    }
    return { isMatched: true, vendor: firstVendor, poNumber: firstPO };
  };

  const buildInitialFormItems = (records: any[], mode: "follow-up" | "lift-material"): RecordLifting[] =>
    records.map((record) => {
      const existLift = record.data.liftingData || {};
      const vData = getVendorData(record);
      return {
        recordId: record.id,
        status: mode,
        followUpDate: "",
        remarks: "",
        liftingData: {
          ...emptyLiftingData(existLift.dispatchDate || ""),
          liftNumber: existLift.liftNumber || "",
          liftingQty: String(record.data.pendingLifted ?? 0),
        },
        indentNumber: record.data.indentNumber,
        quantity: record.data.quantity,
        pendingLifted: record.data.pendingLifted,
        itemName: record.data.itemName,
        approvedQty: record.data.approvedQty || record.data.quantity,
        vendorName: vData.name,
      };
    });

  const openModalForRecords = (records: any[], mode: "follow-up" | "lift-material") => {
    if (records.length === 0) return;
    const ids = records.map((r) => r.id);
    setSelectedRecordIds(ids);
    setSelectedRecordsMap(new Map(records.map((r) => [r.id, r])));
    setProcessMode(mode);

    const today = new Date().toISOString().split("T")[0];

    if (mode === "lift-material") {
      const matchResult = checkVendorPOMatch(records);
      if (records.length > 1 && !matchResult.isMatched) {
        setIsUnifiedMode(false);
        setVendorPOMismatchError("Vendor Name or PO number not matched for the selected items.");
        setCommonVendorPO(null);
        setUnifiedFormData(null);
        setBulkFormData([]);
        setOpen(true);
        return;
      }

      setIsUnifiedMode(records.length > 1);
      setVendorPOMismatchError(null);
      setCommonVendorPO({ vendor: matchResult.vendor, poNumber: matchResult.poNumber });
      setUnifiedFormData({
        status: "lift-material",
        followUpDate: "",
        remarks: "",
        liftingData: emptyLiftingData(today),
      });

      const qtys: Record<string, string> = {};
      records.forEach((record) => {
        qtys[record.id] = String(record?.data?.pendingLifted ?? 0);
      });
      setUnifiedLiftingQtys(qtys);
    } else {
      setIsUnifiedMode(records.length > 1);
      setVendorPOMismatchError(null);
      setCommonVendorPO(null);
      setUnifiedFormData({
        status: "follow-up",
        followUpDate: "",
        remarks: "",
        liftingData: emptyLiftingData(""),
      });
    }

    setBulkFormData(buildInitialFormItems(records, mode));
    setOpen(true);
  };

  const handleProcessOption = (record: any, mode: "follow-up" | "lift-material") => {
    openModalForRecords([record], mode);
  };

  const handleProcessPo = (group: FollowUpPoGroup, mode: "follow-up" | "lift-material") => {
    openModalForRecords(group.items, mode);
  };

  const handleBulkProcessOption = (mode: "follow-up" | "lift-material") => {
    const records = selectedRecordIds
      .map((id) => selectedRecordsMap.get(id))
      .filter(Boolean);
    openModalForRecords(records, mode);
  };

  const handleUnifiedQtyChange = (id: string, value: string) => {
    setUnifiedLiftingQtys((prev) => ({ ...prev, [id]: value }));
  };

  const updateLiftingEntry = (
    recordIndex: number,
    field: keyof LiftingEntry | "paymentStatus",
    value: any
  ) => {
    setBulkFormData((prev) => {
      const updated = [...prev];
      updated[recordIndex] = {
        ...updated[recordIndex],
        liftingData: {
          ...updated[recordIndex].liftingData,
          [field]: value,
        },
      };
      return updated;
    });
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      for (const record of bulkFormData) {
        const origRecord = selectedRecordsMap.get(record.recordId);
        const pendingLifted = parseFloat(origRecord?.data.pendingLifted) || 0;
        const liftQty =
          parseFloat(
            isUnifiedMode
              ? unifiedLiftingQtys[record.recordId] || "0"
              : record.liftingData.liftingQty || "0"
          ) || 0;
        const statusCheck = isUnifiedMode ? unifiedFormData?.status : record.status;

        if (statusCheck === "lift-material") {
          if (liftQty > pendingLifted) {
            toast.error(`Lifting quantity for ${origRecord?.data.indentNumber} cannot exceed remaining quantity of ${pendingLifted}.`);
            return;
          }
          if (liftQty <= 0) {
            toast.error(`Lifting quantity for ${origRecord?.data.indentNumber} must be greater than 0.`);
            return;
          }
        }
      }

      setIsSubmitting(true);

      let commonFileUrl = "";
      let fileToUpload: File | null = null;

      if (isUnifiedMode && unifiedFormData?.status === "lift-material" && unifiedFormData.liftingData.biltyCopy instanceof File) {
        fileToUpload = unifiedFormData.liftingData.biltyCopy;
      } else if (!isUnifiedMode && bulkFormData.length === 1 && bulkFormData[0].status === "lift-material" && bulkFormData[0].liftingData.biltyCopy instanceof File) {
        fileToUpload = bulkFormData[0].liftingData.biltyCopy;
      }

      if (fileToUpload) {
        try {
          const fileData = new FormData();
          fileData.append("file", fileToUpload);
          fileData.append("folder", "bilty-copies");
          const uploadRes = await fetch("/api/upload-supabase", { method: "POST", body: fileData });
          if (!uploadRes.ok) throw new Error(`Upload failed with status ${uploadRes.status}`);
          const uploadJson = await uploadRes.json();
          if (uploadJson.success && uploadJson.url) commonFileUrl = uploadJson.url;
          else throw new Error(uploadJson.error || "Upload failed");
        } catch (err: any) {
          console.error("Bilty Copy upload error:", err);
          toast.warning(`File upload failed: ${err.message}. Proceeding without it.`);
        }
      }

      const recordsToProcess = bulkFormData.map((record) => {
        let currentRecord = { ...record };
        if (isUnifiedMode && unifiedFormData) {
          currentRecord = {
            ...record,
            status: unifiedFormData.status,
            followUpDate: unifiedFormData.followUpDate,
            remarks: unifiedFormData.remarks,
            liftingData: {
              ...record.liftingData,
              ...unifiedFormData.liftingData,
              liftingQty: unifiedLiftingQtys[record.recordId] || "",
              liftNumber: record.liftingData.liftNumber || "",
              biltyCopy: unifiedFormData.liftingData.biltyCopy,
            },
          };
        }

        const lift = currentRecord.liftingData;
        let biltyLink = typeof lift.biltyCopy === "string" ? lift.biltyCopy : "";
        if (currentRecord.status === "lift-material" && lift.biltyCopy instanceof File) {
          biltyLink = commonFileUrl;
        }

        return {
          recordId: currentRecord.recordId,
          indentNumber: currentRecord.indentNumber,
          status: currentRecord.status,
          followUpDate: currentRecord.followUpDate,
          remarks: currentRecord.remarks,
          liftingData: { ...lift, biltyCopy: biltyLink },
        };
      });

      const action = processMode === "follow-up" ? "logFollowUp" : "insertLift";
      const res = await fetch("/api/follow-up-vendor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, records: recordsToProcess }),
      });

      if (!res.ok) throw new Error(`Request failed with status ${res.status}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Submission failed");

      invalidateSidebarCounts();
      resetBulk();
      await fetchData();
      toast.success("Successfully submitted updates");
    } catch (error: any) {
      console.error("Bulk submit error:", error);
      toast.error(error.message || "Failed to submit updates");
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetBulk = () => {
    setOpen(false);
    setSelectedRecordIds([]);
    setSelectedRecordsMap(new Map());
    setBulkFormData([]);
    setIsUnifiedMode(false);
    setCommonVendorPO(null);
    setVendorPOMismatchError(null);
    setUnifiedFormData(null);
    setUnifiedLiftingQtys({});
  };

  const toggleSelect = (record: any) => {
    setSelectedRecordIds((prev) =>
      prev.includes(record.id) ? prev.filter((x) => x !== record.id) : [...prev, record.id]
    );
    setSelectedRecordsMap((prev) => {
      const next = new Map(prev);
      if (next.has(record.id)) next.delete(record.id);
      else next.set(record.id, record);
      return next;
    });
  };

  const togglePoSelect = (group: FollowUpPoGroup) => {
    const groupIds = group.items.map((r) => r.id);
    const allSelected = groupIds.every((id) => selectedRecordIds.includes(id));
    if (allSelected) {
      const drop = new Set(groupIds);
      setSelectedRecordIds((prev) => prev.filter((id) => !drop.has(id)));
      setSelectedRecordsMap((prev) => {
        const next = new Map(prev);
        groupIds.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setSelectedRecordIds((prev) => Array.from(new Set([...prev, ...groupIds])));
      setSelectedRecordsMap((prev) => {
        const next = new Map(prev);
        group.items.forEach((r) => next.set(r.id, r));
        return next;
      });
    }
  };

  const selectAllPage = () => {
    const pageItems = pendingPoGroups.flatMap((g) => g.items);
    const pageIds = pageItems.map((r) => r.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedRecordIds.includes(id));
    if (allSelected) {
      const drop = new Set(pageIds);
      setSelectedRecordIds((prev) => prev.filter((id) => !drop.has(id)));
      setSelectedRecordsMap((prev) => {
        const next = new Map(prev);
        pageIds.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setSelectedRecordIds((prev) => Array.from(new Set([...prev, ...pageIds])));
      setSelectedRecordsMap((prev) => {
        const next = new Map(prev);
        pageItems.forEach((r) => next.set(r.id, r));
        return next;
      });
    }
  };

  const isBulkValid = (() => {
    if (vendorPOMismatchError) return false;
    if (processMode === "follow-up") {
      if (isUnifiedMode) return !!(unifiedFormData && unifiedFormData.followUpDate);
      return bulkFormData.length > 0 && !!bulkFormData[0].followUpDate;
    }
    if (isUnifiedMode && unifiedFormData) {
      if (!unifiedFormData.status) return false;
      if (unifiedFormData.status === "lift-material") {
        const e = unifiedFormData.liftingData;
        const allQtysFilled = selectedRecordIds.every((id) => {
          const val = unifiedLiftingQtys[id];
          return val !== undefined && val !== null && String(val).trim() !== "";
        });
        return !!(
          e.transporterName &&
          e.vehicleNumber &&
          e.contactNumber &&
          e.lrNumber &&
          e.biltyCopy &&
          e.dispatchDate &&
          e.freightAmount &&
          allQtysFilled
        );
      }
      return false;
    }
    return (
      bulkFormData.length > 0 &&
      bulkFormData.every((item) => {
        if (!item.status) return false;
        if (item.status === "lift-material") {
          const e = item.liftingData;
          return !!(
            e.transporterName &&
            e.vehicleNumber &&
            e.contactNumber &&
            e.lrNumber &&
            e.biltyCopy &&
            e.dispatchDate &&
            e.freightAmount &&
            e.liftingQty
          );
        }
        return false;
      })
    );
  })();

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
      const res = await fetch(`/api/follow-up-vendor?${qs}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to fetch export data");
      const rows: any[] = json.data || [];

      const exportCols = visiblePendingColumnsList;
      const headers = exportCols.map((c) => c.label);

      const rowData = rows.map((record) => {
        const v = getVendorData(record);
        return exportCols.map((col) => {
          switch (col.key) {
            case "planned5":
            case "estimatedDate":
              return formatDateDash(record.data[col.key]);
            case "vendor":
              return v.name || "-";
            case "rate":
              return v.rate ?? "-";
            case "terms":
              return v.terms || "-";
            case "delivery":
              return v.delivery ? new Date(v.delivery).toLocaleDateString("en-IN") : "-";
            case "warranty":
              return v.warrantyType ? v.warrantyType.charAt(0).toUpperCase() + v.warrantyType.slice(1) : "-";
            case "warrantyAttach":
              return typeof v.attachment === "string" && v.attachment ? v.attachment : "-";
            case "approvedBy":
              return v.approvedBy || "-";
            case "poNumber":
              return v.poNumber || "-";
            case "basicValue":
              return v.basicValue ?? "-";
            case "totalWithTax":
              return v.totalWithTax ?? "-";
            case "poCopy":
              return typeof v.poCopy === "string" && v.poCopy ? v.poCopy : "-";
            default:
              return record.data[col.key] ?? "-";
          }
        });
      });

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
      link.setAttribute("download", `Pending_Vendor_FollowUp_${new Date().toISOString().split("T")[0]}.csv`);
      link.style.visibility = "hidden";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success(`Exported ${rows.length} pending indents`);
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
                  {pendingPoCount}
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
                placeholder="Search PO, Indent, Item, Vendor..."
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
              {selectedRecordIds.length > 0 && activeTab === "pending" && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="sm"
                      className="h-9 px-3 bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-medium"
                    >
                      Process Selected ({selectedRecordIds.length})
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="bg-card border shadow-md">
                    <DropdownMenuItem onClick={() => handleBulkProcessOption("follow-up")} className="cursor-pointer text-sm">
                      Follow-Up
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleBulkProcessOption("lift-material")} className="cursor-pointer text-sm">
                      Material Lifting
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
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

        {/* PENDING (PO-grouped collapsible accordion) */}
        <TabsContent value="pending" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
          <FollowUpVendorPending
            poGroups={pendingPoGroups}
            selectedRecordIds={selectedRecordIds}
            toggleSelect={toggleSelect}
            togglePoSelect={togglePoSelect}
            selectAllPage={selectAllPage}
            columns={visiblePendingColumnsList}
            handleProcessOption={handleProcessOption}
            handleProcessPo={handleProcessPo}
            getVendorData={getVendorData}
            page={pendingPage}
            pageSize={pendingPageSize}
            totalCount={pendingPoCount}
            onPageChange={setPendingPage}
            onPageSizeChange={(s) => { setPendingPageSize(s); setPendingPage(1); }}
            loading={isLoading && activeTab === "pending"}
          />
        </TabsContent>

        {/* HISTORY (flat lift-level server-paginated table) */}
        <TabsContent value="history" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
          <FollowUpVendorHistory
            history={historyRows}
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

      {/* BULK MODAL */}
      <Dialog open={open} onOpenChange={(v) => { if (!v) resetBulk(); else setOpen(true); }}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-5xl max-h-[85vh] sm:max-h-[90vh] flex flex-col p-4 sm:p-6">
          <DialogHeader className="shrink-0">
            <DialogTitle>
              {processMode === "follow-up" ? "Follow-Up Details" : "Bulk Follow-Up & Dispatch"}
            </DialogTitle>
            <p className="text-sm text-gray-600">
              {vendorPOMismatchError
                ? "Cannot proceed with submission."
                : isUnifiedMode
                  ? `Updating ${bulkFormData.length} indents with common details.`
                  : "Update selected indent details."}
            </p>
          </DialogHeader>

          {vendorPOMismatchError ? (
            <div className="flex-1 flex flex-col items-center justify-center py-8 overflow-y-auto">
              <div className="bg-red-50 border border-red-200 rounded-lg p-6 max-w-md text-center">
                <X className="w-12 h-12 text-red-500 mx-auto mb-4" />
                <h4 className="text-lg font-semibold text-red-700 mb-2">Cannot Proceed</h4>
                <p className="text-red-600">{vendorPOMismatchError}</p>
                <p className="text-sm text-gray-500 mt-4">
                  Please select items with the same Vendor and PO Number to use bulk lifting.
                </p>
              </div>
            </div>
          ) : processMode === "follow-up" ? (
            <form onSubmit={handleBulkSubmit} className="flex-1 overflow-y-auto space-y-6 pr-1 -mr-1">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
                <h4 className="font-semibold text-slate-800 border-b pb-2">Selected Indents ({bulkFormData.length})</h4>
                <div className="space-y-2 max-h-[180px] overflow-y-auto pr-1">
                  {bulkFormData.map((item) => (
                    <div key={item.recordId} className="bg-white border border-slate-200 rounded-md p-3 shadow-2xs">
                      <div className="font-bold text-slate-900 text-sm">
                        Lift the Material - Indent No. {item.indentNumber}
                      </div>
                      <div className="text-xs text-slate-600 mt-1 flex flex-wrap gap-x-2 gap-y-1">
                        <span>{item.itemName || "-"}</span>
                        <span className="text-slate-300">|</span>
                        <span>Qty: {item.approvedQty}</span>
                        <span className="text-slate-300">|</span>
                        <span>Vendor: {item.vendorName || "-"}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="border rounded-lg p-4 sm:p-6 bg-white shadow-sm space-y-4">
                <h4 className="font-semibold text-lg mb-2">Follow-Up Form</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-slate-800">
                      Estimated Date *
                    </Label>
                    <Input
                      type="date"
                      required
                      value={
                        isUnifiedMode
                          ? unifiedFormData?.followUpDate || ""
                          : bulkFormData[0]?.followUpDate || ""
                      }
                      onChange={(e) => {
                        if (isUnifiedMode) {
                          setUnifiedFormData((prev) =>
                            prev ? { ...prev, followUpDate: e.target.value } : null
                          );
                        } else {
                          setBulkFormData((prev) => {
                            const updated = [...prev];
                            if (updated[0]) updated[0] = { ...updated[0], followUpDate: e.target.value };
                            return updated;
                          });
                        }
                      }}
                      className="bg-white"
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-slate-800">
                      Remarks
                    </Label>
                    <Input
                      placeholder="Enter remarks..."
                      value={
                        isUnifiedMode
                          ? unifiedFormData?.remarks || ""
                          : bulkFormData[0]?.remarks || ""
                      }
                      onChange={(e) => {
                        if (isUnifiedMode) {
                          setUnifiedFormData((prev) =>
                            prev ? { ...prev, remarks: e.target.value } : null
                          );
                        } else {
                          setBulkFormData((prev) => {
                            const updated = [...prev];
                            if (updated[0]) updated[0] = { ...updated[0], remarks: e.target.value };
                            return updated;
                          });
                        }
                      }}
                      className="bg-white"
                    />
                  </div>
                </div>
              </div>
            </form>
          ) : isUnifiedMode && unifiedFormData ? (
            <form onSubmit={handleBulkSubmit} className="flex-1 overflow-y-auto space-y-6 pr-1 -mr-1">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
                <h4 className="font-semibold text-slate-800 border-b pb-2">Selected Indents ({bulkFormData.length})</h4>
                <div className="space-y-2 max-h-[180px] overflow-y-auto pr-1">
                  {bulkFormData.map((item) => (
                    <div key={item.recordId} className="bg-white border border-slate-200 rounded-md p-3 shadow-2xs">
                      <div className="font-bold text-slate-900 text-sm">
                        Lift the Material - Indent No. {item.indentNumber}
                      </div>
                      <div className="text-xs text-slate-600 mt-1 flex flex-wrap gap-x-2 gap-y-1">
                        <span>{item.itemName || "-"}</span>
                        <span className="text-slate-300">|</span>
                        <span>Qty: {item.approvedQty}</span>
                        <span className="text-slate-300">|</span>
                        <span>Vendor: {item.vendorName || "-"}</span>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600 pt-2 border-t border-slate-200">
                  <span><strong>Vendor:</strong> {commonVendorPO?.vendor}</span>
                  <span><strong>PO Number:</strong> {commonVendorPO?.poNumber}</span>
                </div>
              </div>

              <div className="border rounded-lg p-4 sm:p-6 bg-white shadow-sm space-y-4">
                <h4 className="font-semibold text-lg">Common Details for All Selected Items</h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-green-50/50 rounded-lg border border-green-100">
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Transporter *</Label>
                    <TransporterCombobox
                      value={unifiedFormData.liftingData.transporterName}
                      onChange={(val) =>
                        setUnifiedFormData((prev) => prev ? {
                          ...prev,
                          liftingData: { ...prev.liftingData, transporterName: val }
                        } : null)
                      }
                      options={transporterList}
                      onCreate={(val) =>
                        setTransporterList((prev) => prev.includes(val) ? prev : [...prev, val])
                      }
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Vehicle No *</Label>
                    <Input
                      className="bg-white border-green-200 uppercase"
                      value={unifiedFormData.liftingData.vehicleNumber}
                      onChange={(e) =>
                        setUnifiedFormData((prev) => prev ? {
                          ...prev,
                          liftingData: { ...prev.liftingData, vehicleNumber: e.target.value.toUpperCase() }
                        } : null)
                      }
                      required
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Contact No *</Label>
                    <Input
                      className="bg-white border-green-200"
                      value={unifiedFormData.liftingData.contactNumber}
                      onChange={(e) =>
                        setUnifiedFormData((prev) => prev ? {
                          ...prev,
                          liftingData: { ...prev.liftingData, contactNumber: e.target.value }
                        } : null)
                      }
                      required
                      placeholder="Driver contact info"
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">LR No *</Label>
                    <Input
                      className="bg-white border-green-200"
                      value={unifiedFormData.liftingData.lrNumber}
                      onChange={(e) =>
                        setUnifiedFormData((prev) => prev ? {
                          ...prev,
                          liftingData: { ...prev.liftingData, lrNumber: e.target.value }
                        } : null)
                      }
                      required
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Dispatch Date *</Label>
                    <Input
                      type="date"
                      className="bg-white border-green-200"
                      value={unifiedFormData.liftingData.dispatchDate}
                      onChange={(e) =>
                        setUnifiedFormData((prev) => prev ? {
                          ...prev,
                          liftingData: { ...prev.liftingData, dispatchDate: e.target.value }
                        } : null)
                      }
                      required
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Expected Delivery Date</Label>
                    <Input
                      type="date"
                      className="bg-white border-green-200"
                      value={unifiedFormData.liftingData.expectedDeliveryDate}
                      onChange={(e) =>
                        setUnifiedFormData((prev) => prev ? {
                          ...prev,
                          liftingData: { ...prev.liftingData, expectedDeliveryDate: e.target.value }
                        } : null)
                      }
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Freight Amt *</Label>
                    <Input
                      type="number"
                      step="0.01"
                      className="bg-white border-green-200"
                      value={unifiedFormData.liftingData.freightAmount}
                      onChange={(e) =>
                        setUnifiedFormData((prev) => prev ? {
                          ...prev,
                          liftingData: { ...prev.liftingData, freightAmount: e.target.value }
                        } : null)
                      }
                      required
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Advance Amt</Label>
                    <Input
                      type="number"
                      step="0.01"
                      className="bg-white border-green-200"
                      value={unifiedFormData.liftingData.advanceAmount}
                      onChange={(e) =>
                        setUnifiedFormData((prev) => prev ? {
                          ...prev,
                          liftingData: { ...prev.liftingData, advanceAmount: e.target.value }
                        } : null)
                      }
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Payment Date</Label>
                    <Input
                      type="date"
                      className="bg-white border-green-200"
                      value={unifiedFormData.liftingData.paymentDate}
                      onChange={(e) =>
                        setUnifiedFormData((prev) => prev ? {
                          ...prev,
                          liftingData: { ...prev.liftingData, paymentDate: e.target.value }
                        } : null)
                      }
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Payment Status</Label>
                    <Select
                      value={unifiedFormData.liftingData.paymentStatus || ""}
                      onValueChange={(val) =>
                        setUnifiedFormData((prev) => prev ? {
                          ...prev,
                          liftingData: { ...prev.liftingData, paymentStatus: val }
                        } : null)
                      }
                    >
                      <SelectTrigger className="bg-white border-green-200">
                        <SelectValue placeholder="Select status..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="to_pay">To Pay</SelectItem>
                        <SelectItem value="for_pay">For Pay</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="col-span-full">
                    <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Bilty Copy *</Label>
                    <input
                      type="file"
                      accept=".pdf,.jpg,.png"
                      onChange={(e) =>
                        setUnifiedFormData((prev) => prev ? {
                          ...prev,
                          liftingData: { ...prev.liftingData, biltyCopy: e.target.files?.[0] || null }
                        } : null)
                      }
                      className="hidden"
                      id="unified-file"
                    />
                    <label
                      htmlFor="unified-file"
                      className="flex items-center justify-center w-full p-4 border-2 border-dashed border-green-300 rounded-lg cursor-pointer bg-white hover:bg-green-50 transition-colors"
                    >
                      <Upload className="w-5 h-5 mr-3 text-green-600" />
                      <span className="text-green-700 font-medium">Upload Bilty Copy</span>
                    </label>
                    {unifiedFormData.liftingData.biltyCopy && (
                      <div className="mt-2 p-2 bg-white rounded border border-green-100 text-xs text-green-700 flex items-center gap-2">
                        <FileText className="w-4 h-4 shrink-0" />
                        <span className="font-medium truncate">{unifiedFormData.liftingData.biltyCopy.name}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-3 pt-4 border-t border-gray-200">
                  <h5 className="font-semibold text-green-900">Per-Indent Quantities</h5>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {bulkFormData.map((item) => {
                      const record = selectedRecordsMap.get(item.recordId);
                      return (
                        <div key={item.recordId} className="flex flex-col gap-2 p-3 bg-white border border-gray-200 rounded-md">
                          <div className="flex justify-between items-center gap-2 text-sm">
                            <span className="font-mono font-semibold shrink-0">{record?.data.indentNumber}</span>
                            <span className="text-gray-500 truncate" title={record?.data.itemName}>
                              {record?.data.itemName}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Label className="text-xs text-gray-500 whitespace-nowrap">Lifting Qty *</Label>
                            <Input
                              type="number"
                              min="0.01"
                              max={record?.data.pendingLifted}
                              step="0.01"
                              className="h-8 text-sm"
                              value={unifiedLiftingQtys[item.recordId] || ""}
                              onChange={(e) => handleUnifiedQtyChange(item.recordId, e.target.value)}
                              required
                              placeholder={`Max: ${record?.data.pendingLifted}`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="p-4 bg-blue-50 rounded border border-blue-100">
                  <Label>Remarks (Optional)</Label>
                  <Textarea
                    className="bg-white mt-1.5"
                    value={unifiedFormData.remarks}
                    onChange={(e) =>
                      setUnifiedFormData((prev) => prev ? { ...prev, remarks: e.target.value } : null)
                    }
                  />
                </div>
              </div>
            </form>
          ) : (
            <form onSubmit={handleBulkSubmit} className="flex-1 overflow-y-auto space-y-6 pr-1 -mr-1">
              {bulkFormData.map((item, recordIdx) => {
                const record = selectedRecordsMap.get(item.recordId);
                if (!record) return null;
                const v = getVendorData(record);
                return (
                  <div key={item.recordId} className="border rounded-lg p-4 sm:p-6 bg-white shadow-sm space-y-4">
                    <div>
                      <h4 className="font-semibold text-lg">
                        Lift the Material - Indent No. {record.data.indentNumber}
                      </h4>
                      <p className="text-sm text-gray-600 break-words">
                        {record.data.itemName} | Qty: {record.data.quantity} | Vendor: {v.name}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-green-50/50 rounded-lg border border-green-100">
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Lifting Qty *</Label>
                        <Input
                          type="number"
                          min="0.01"
                          max={record?.data.pendingLifted}
                          step="0.01"
                          className="bg-white border-green-200 focus:ring-green-500"
                          value={item.liftingData.liftingQty}
                          onChange={(e) => updateLiftingEntry(recordIdx, "liftingQty", e.target.value)}
                          required
                          placeholder={`Max: ${record?.data.pendingLifted}`}
                        />
                      </div>
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Transporter *</Label>
                        <TransporterCombobox
                          value={item.liftingData.transporterName}
                          onChange={(val) => updateLiftingEntry(recordIdx, "transporterName", val)}
                          options={transporterList}
                          onCreate={(val) =>
                            setTransporterList((prev) => prev.includes(val) ? prev : [...prev, val])
                          }
                        />
                      </div>
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Vehicle No *</Label>
                        <Input
                          className="bg-white border-green-200 uppercase"
                          value={item.liftingData.vehicleNumber}
                          onChange={(e) => updateLiftingEntry(recordIdx, "vehicleNumber", e.target.value.toUpperCase())}
                          required
                        />
                      </div>
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Contact No *</Label>
                        <Input
                          className="bg-white border-green-200"
                          value={item.liftingData.contactNumber}
                          onChange={(e) => updateLiftingEntry(recordIdx, "contactNumber", e.target.value)}
                          required
                          placeholder="Driver contact info"
                        />
                      </div>
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">LR No *</Label>
                        <Input
                          className="bg-white border-green-200"
                          value={item.liftingData.lrNumber}
                          onChange={(e) => updateLiftingEntry(recordIdx, "lrNumber", e.target.value)}
                          required
                        />
                      </div>
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Dispatch Date *</Label>
                        <Input
                          type="date"
                          className="bg-white border-green-200"
                          value={item.liftingData.dispatchDate}
                          onChange={(e) => updateLiftingEntry(recordIdx, "dispatchDate", e.target.value)}
                          required
                        />
                      </div>
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Expected Delivery Date</Label>
                        <Input
                          type="date"
                          className="bg-white border-green-200"
                          value={item.liftingData.expectedDeliveryDate}
                          onChange={(e) => updateLiftingEntry(recordIdx, "expectedDeliveryDate", e.target.value)}
                        />
                      </div>
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Freight Amt *</Label>
                        <Input
                          type="number"
                          step="0.01"
                          className="bg-white border-green-200"
                          value={item.liftingData.freightAmount}
                          onChange={(e) => updateLiftingEntry(recordIdx, "freightAmount", e.target.value)}
                          required
                        />
                      </div>
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Advance Amt</Label>
                        <Input
                          type="number"
                          step="0.01"
                          className="bg-white border-green-200"
                          value={item.liftingData.advanceAmount}
                          onChange={(e) => updateLiftingEntry(recordIdx, "advanceAmount", e.target.value)}
                        />
                      </div>
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Payment Date</Label>
                        <Input
                          type="date"
                          className="bg-white border-green-200"
                          value={item.liftingData.paymentDate}
                          onChange={(e) => updateLiftingEntry(recordIdx, "paymentDate", e.target.value)}
                        />
                      </div>
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Payment Status</Label>
                        <Select
                          value={item.liftingData.paymentStatus || ""}
                          onValueChange={(val) => updateLiftingEntry(recordIdx, "paymentStatus", val)}
                        >
                          <SelectTrigger className="bg-white border-green-200">
                            <SelectValue placeholder="Select status..." />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="to_pay">To Pay</SelectItem>
                            <SelectItem value="for_pay">For Pay</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="col-span-full">
                        <Label className="text-xs font-semibold uppercase tracking-wider text-green-800">Bilty Copy *</Label>
                        <input
                          type="file"
                          accept=".pdf,.jpg,.png"
                          onChange={(e) => updateLiftingEntry(recordIdx, "biltyCopy", e.target.files?.[0] || null)}
                          className="hidden"
                          id={`file-${recordIdx}`}
                        />
                        <label
                          htmlFor={`file-${recordIdx}`}
                          className="flex items-center justify-center w-full p-4 border-2 border-dashed border-green-300 rounded-lg cursor-pointer bg-white hover:bg-green-50 transition-colors"
                        >
                          <Upload className="w-5 h-5 mr-3 text-green-600" />
                          <span className="text-green-700 font-medium">Upload Bilty Copy</span>
                        </label>
                        {item.liftingData.biltyCopy && (
                          <div className="mt-2 p-2 bg-white rounded border border-green-100 text-xs text-green-700 flex items-center gap-2">
                            <FileText className="w-4 h-4 shrink-0" />
                            <span className="font-medium truncate">{item.liftingData.biltyCopy.name}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="p-4 bg-blue-50 rounded border border-blue-100">
                      <Label>Remarks (Optional)</Label>
                      <Textarea
                        className="bg-white mt-1.5"
                        value={item.remarks}
                        onChange={(e) =>
                          setBulkFormData((prev) => {
                            const updated = [...prev];
                            updated[recordIdx] = { ...updated[recordIdx], remarks: e.target.value };
                            return updated;
                          })
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </form>
          )}

          <DialogFooter className="shrink-0 border-t pt-3 flex-col-reverse sm:flex-row gap-2 sm:justify-end">
            <Button type="button" variant="outline" onClick={resetBulk} className="w-full sm:w-auto">
              Cancel
            </Button>
            <Button onClick={handleBulkSubmit} disabled={!isBulkValid || isSubmitting} className="w-full sm:w-auto">
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                "Submit All"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Admin: Edit History (lift) record modal */}
      <Dialog open={openEditModal} onOpenChange={setOpenEditModal}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md max-h-[85vh] flex flex-col p-4 sm:p-6 bg-white">
          <DialogHeader className="shrink-0">
            <DialogTitle className="text-indigo-950">
              Edit Lift — {editingLiftRow?.liftNo}
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto space-y-4 py-2 pr-1 -mr-1">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">Qty Lifted</Label>
              <Input
                type="number"
                step="0.01"
                value={editFormData.liftingQty}
                onChange={(e) => setEditFormData((prev) => ({ ...prev, liftingQty: e.target.value }))}
                className="h-9 text-sm"
              />
              <p className="text-[11px] text-slate-500">Pending Dispatch Qty is recalculated live from this value.</p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">LR Number</Label>
              <Input
                value={editFormData.lrNo}
                onChange={(e) => setEditFormData((prev) => ({ ...prev, lrNo: e.target.value }))}
                className="h-9 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">Payment Status</Label>
              <Input
                value={editFormData.paymentStatus}
                onChange={(e) => setEditFormData((prev) => ({ ...prev, paymentStatus: e.target.value }))}
                className="h-9 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">Bilty Copy</Label>
              <Input
                type="file"
                accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                onChange={(e) => setEditFormData((prev) => ({ ...prev, biltyCopy: e.target.files?.[0] || prev.biltyCopy }))}
                className="h-9 text-sm"
              />
              {typeof editFormData.biltyCopy === "string" && editFormData.biltyCopy && (
                <a href={editFormData.biltyCopy} target="_blank" rel="noopener noreferrer" className="text-xs text-indigo-600 hover:underline">
                  View current Bilty Copy
                </a>
              )}
            </div>
          </div>
          <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpenEditModal(false)} disabled={isSavingEdit} className="w-full sm:w-auto">
              Cancel
            </Button>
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
