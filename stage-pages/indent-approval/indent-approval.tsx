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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  XCircle,
  Package,
  Calendar,
  Warehouse,
  User,
  FileText,
  Hash,
  Clock,
  UserCheck,
  Tag,
  Loader2,
  Send,
  ClipboardList,
  History,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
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
import { Check, ChevronsUpDown } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { loadIndentDropdowns } from "@/lib/indent-dropdowns";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
import IndentApprovalPending from "./indent-approval-pending";
import IndentApprovalHistory from "./indent-approval-history";

const PENDING_COLUMNS = [
  { key: "indentNumber", label: "Indent", icon: Hash },
  { key: "plannedDate", label: "Planned", icon: Calendar },
  { key: "createdBy", label: "Created By", icon: User },
  { key: "category", label: "Category", icon: FileText },
  { key: "itemName", label: "Item", icon: Package },
  { key: "quantity", label: "Qty", icon: Package },
  { key: "warehouseLocation", label: "Warehouse", icon: Warehouse },
  { key: "itemCode", label: "Item Code", icon: Hash },
  { key: "leadTime", label: "Lead Time", icon: Clock },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNumber", label: "Indent", icon: Hash },
  { key: "plannedDate", label: "Planned", icon: Calendar },
  { key: "actualDate", label: "Actual", icon: Calendar },
  { key: "delay", label: "Delay", icon: Clock },
  { key: "createdBy", label: "Created By", icon: User },
  { key: "category", label: "Category", icon: FileText },
  { key: "itemName", label: "Item", icon: Package },
  { key: "quantity", label: "Qty", icon: Package },
  { key: "approvedQty", label: "Approved Qty", icon: Package },
  { key: "warehouseLocation", label: "Warehouse", icon: Warehouse },
  { key: "itemCode", label: "Item Code", icon: Hash },
  { key: "leadTime", label: "Lead Time", icon: Clock },
  { key: "status", label: "Status", icon: Tag },
  { key: "remarks", label: "Remarks", icon: FileText },
] as const;

// Defined at module scope (not inside Stage2) so its identity stays stable across
// re-renders — a component defined inside another component's render body gets a new
// function reference every render, which makes React unmount+remount it (and its whole
// Popover/Command DOM subtree) on every keystroke anywhere in the parent form. That was
// the cause of the typing lag in the edit modal below.
function Combobox({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder,
  disabled,
}: {
  options: string[];
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  searchPlaceholder: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn("w-full justify-between font-normal", !value && "text-muted-foreground")}
          disabled={disabled}
        >
          <span className="truncate">{value || placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0">
        <Command>
          <CommandInput placeholder={searchPlaceholder} />
          {/* shortcut: stopPropagation keeps mouse-wheel scroll working — Radix Dialog's body
              scroll-lock otherwise intercepts wheel events before they reach this Popover's
              portal content, since it renders outside the Dialog's own DOM subtree. */}
          <CommandList
            className="max-h-[250px] overflow-y-auto"
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            <CommandEmpty>
              <div className="py-3 px-4 text-xs text-slate-500">
                No matching item. Ask an admin to add it under Master &rarr; Items first.
              </div>
            </CommandEmpty>
            <CommandGroup>
              {options.map((option) => (
                <CommandItem
                  key={option}
                  value={option}
                  onSelect={() => {
                    onChange(option);
                    setOpen(false);
                  }}
                >
                  <Check className={cn("mr-2 h-4 w-4", value === option ? "opacity-100" : "opacity-0")} />
                  {option}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export default function Stage2() {
  const { role, records: recordsAccess } = useAuth();
  const isAdmin = role?.toUpperCase() === "ADMIN";
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Admin-only History edit modal — lets a mistaken category/item/warehouse/approvedQty
  // be corrected after approval. See app/api/indent-approval/route.ts's "editHistory"
  // action for what this cascades into (indent_generation + indent-approval tables).
  const [openEditModal, setOpenEditModal] = useState(false);
  const [editingRecord, setEditingRecord] = useState<any>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editFormData, setEditFormData] = useState({
    category: "",
    itemName: "",
    itemCode: "",
    warehouseLocation: "",
    approvedQty: "",
  });
  const [warehouseOptions, setWarehouseOptions] = useState<string[]>([]);
  const [dropdownData, setDropdownData] = useState<Array<{ itemCode: string; category: string; itemName: string; purchaser: string }>>([]);
  const [purchaserOptions, setPurchaserOptions] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    loadIndentDropdowns().then((data) => {
      if (cancelled) return;
      setWarehouseOptions(data.warehouseOptions);
      setDropdownData(data.dropdownData);
      setPurchaserOptions(data.purchaserOptions);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const categoryOptions = useMemo(
    () => [...new Set(dropdownData.map((item) => item.category))].filter(Boolean),
    [dropdownData]
  );

  const getItemsByCategory = (category: string) => {
    const items = dropdownData.filter((item) => item.category === category);
    return Array.from(new Map(items.map((item) => [item.itemName, item])).values());
  };

  // lto_items (the shared Lead-To-Order/OTP/Service item catalog — dropdownData below is
  // sourced from it, see app/api/dropdowns/route.ts) is also PFMS's item catalog now. An
  // indent can be raised (from Create Indent, or automatically from OTP) against a name
  // that's either (a) not in the catalog at all yet, or (b) in the catalog but still "New"
  // — synced in with just a name, item_code blank. (a) can't be approved until someone adds
  // the item to Item Master or re-maps this indent to the correct, already-registered item
  // (Fix Item modal, below). (b) can't be approved until an admin picks its Category +
  // Purchaser so a code can be generated (Resolve New Item modal, below) — see
  // app/api/indent-approval/route.ts's "resolveNewItem" action.
  const registeredItemNames = useMemo(
    () => new Set(dropdownData.map((item) => item.itemName.trim().toLowerCase())),
    [dropdownData]
  );

  // Name (lowercased) -> itemCode, for the catalog rows that DO exist — used to tell a
  // genuinely-unregistered item apart from a registered-but-still-"New" one.
  const itemCodeByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of dropdownData) {
      const key = item.itemName.trim().toLowerCase();
      if (!map.has(key)) map.set(key, (item.itemCode || "").trim());
    }
    return map;
  }, [dropdownData]);

  const categoryByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of dropdownData) {
      const key = item.itemName.trim().toLowerCase();
      if (!map.has(key) && item.category) map.set(key, item.category);
    }
    return map;
  }, [dropdownData]);

  const isNewItem = (name: string) => {
    const key = (name || "").trim().toLowerCase();
    return registeredItemNames.has(key) && !itemCodeByName.get(key);
  };

  const [openFixItemModal, setOpenFixItemModal] = useState(false);
  const [fixingRecord, setFixingRecord] = useState<any>(null);
  const [isSavingFix, setIsSavingFix] = useState(false);
  const [fixFormData, setFixFormData] = useState({ category: "", itemName: "", itemCode: "" });

  const handleOpenFixItem = (record: any) => {
    setFixingRecord(record);
    setFixFormData({ category: "", itemName: "", itemCode: "" });
    setOpenFixItemModal(true);
  };

  const handleSaveFixItem = async () => {
    if (!fixingRecord || !fixFormData.itemName) return;
    setIsSavingFix(true);
    try {
      const res = await fetch("/api/indent-approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "editHistory",
          indentNo: fixingRecord.data.indentNumber,
          category: fixFormData.category,
          itemName: fixFormData.itemName,
          itemCode: fixFormData.itemCode,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to fix item");

      toast.success("Item re-mapped to Item Master");
      setOpenFixItemModal(false);
      setFixingRecord(null);
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || "Failed to fix item");
    } finally {
      setIsSavingFix(false);
    }
  };

  // Resolve one or more "New" items (registered in the catalog, item_code still blank)
  // blocking the current Submit Approval attempt. One row per distinct new item name among
  // the selected records — Category defaults to whatever the catalog already has (often
  // blank), Purchaser has no default (must be picked).
  const [openResolveNewItemModal, setOpenResolveNewItemModal] = useState(false);
  const [newItemsToResolve, setNewItemsToResolve] = useState<{ itemName: string; category: string; purchaser: string }[]>([]);
  const [isSavingResolve, setIsSavingResolve] = useState(false);

  const updateResolveField = (itemName: string, field: "category" | "purchaser", value: string) => {
    setNewItemsToResolve((prev) =>
      prev.map((row) => (row.itemName === itemName ? { ...row, [field]: value } : row))
    );
  };

  const handleSaveResolveNewItems = async () => {
    const incomplete = newItemsToResolve.filter((r) => !r.category.trim() || !r.purchaser.trim());
    if (incomplete.length > 0) {
      toast.error("Pick a Category and Purchaser for every item before saving.");
      return;
    }

    setIsSavingResolve(true);
    try {
      const results = await Promise.all(
        newItemsToResolve.map(async (row) => {
          const res = await fetch("/api/indent-approval", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "resolveNewItem",
              itemName: row.itemName,
              category: row.category,
              purchaser: row.purchaser,
            }),
          });
          return res.json();
        })
      );

      const failures = results.filter((r) => !r.success);
      if (failures.length > 0) {
        toast.error(`${failures.length} of ${newItemsToResolve.length} item(s) failed: ${failures[0].error || "Unknown error"}`);
      } else {
        toast.success(`${newItemsToResolve.length} item(s) resolved — item code generated. Click Submit Approval again to continue.`);
      }

      setOpenResolveNewItemModal(false);
      setNewItemsToResolve([]);
      if (failures.length < newItemsToResolve.length) {
        const refreshed = await loadIndentDropdowns(true);
        setWarehouseOptions(refreshed.warehouseOptions);
        setDropdownData(refreshed.dropdownData);
        setPurchaserOptions(refreshed.purchaserOptions);
      }
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || "Failed to resolve item(s)");
    } finally {
      setIsSavingResolve(false);
    }
  };

  const handleOpenEditHistory = (record: any) => {
    setEditingRecord(record);
    setEditFormData({
      category: record.data.category || "",
      itemName: record.data.itemName || "",
      itemCode: record.data.itemCode || "",
      warehouseLocation: record.data.warehouseLocation || "",
      approvedQty: record.data.approvedQty ?? "",
    });
    setOpenEditModal(true);
  };

  const handleSaveEditHistory = async () => {
    if (!editingRecord) return;
    setIsSavingEdit(true);
    try {
      const res = await fetch("/api/indent-approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "editHistory",
          indentNo: editingRecord.data.indentNumber,
          category: editFormData.category,
          itemName: editFormData.itemName,
          itemCode: editFormData.itemCode,
          warehouseLocation: editFormData.warehouseLocation,
          approvedQty: editFormData.approvedQty,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to save changes");

      // approvedQty can change Follow-Up Vendor's pendingLifted count.
      invalidateSidebarCounts();
      toast.success("Indent record updated");
      setOpenEditModal(false);
      setEditingRecord(null);
      await fetchData();
    } catch (err: any) {
      toast.error(err.message || "Failed to save changes");
    } finally {
      setIsSavingEdit(false);
    }
  };

  // selectedRecordsMap holds the full row for every selected id, not just its id — needed so
  // a selection made on one page survives a page change (pendingRows only ever holds the
  // CURRENT page's rows now that this stage is server-paginated; see
  // sql-queries/2026-12-21_indent-approval-rpc-pagination.sql). Same pattern as Serial
  // Generation's selectedRecordsMap.
  const [selectedRecords, setSelectedRecords] = useState<string[]>([]);
  const [selectedRecordsMap, setSelectedRecordsMap] = useState<Map<string, any>>(new Map());
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");
  const [indentFilter, setIndentFilter] = useState<"no_filter" | "increasing" | "decreasing">("no_filter");
  const [statusFilter, setStatusFilter] = useState<"all" | "approved" | "rejected">("all");
  // Reuses warehouseOptions from the single deduped section=create-indent fetch above
  // instead of firing a separate dropdowns?section=warehouses request on mount.
  const locationFilterOptions = warehouseOptions;
  const [locationFilter, setLocationFilter] = useState("All");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [approvalForm, setApprovalForm] = useState({
    status: "",
    approvedQty: "",
    vendorType: "",
    remarks: "",
    attachment: null as File | null,
  });

  const [lineItemsData, setLineItemsData] = useState<Record<string, { approvedQty: string; status: string; vendorType: string }>>({});

  useEffect(() => {
    if (isModalOpen) {
      const initial: Record<string, { approvedQty: string; status: string; vendorType: string }> = {};
      selectedRecords.forEach(id => {
        const item = selectedRecordsMap.get(id);
        initial[id] = {
          approvedQty: item?.data.quantity || "",
          status: "approved",
          vendorType: "regular"
        };
      });
      setLineItemsData(initial);
    }
  }, [isModalOpen]);

  const [pendingRows, setPendingRows] = useState<any[]>([]);
  const [historyRows, setHistoryRows] = useState<any[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [historyCount, setHistoryCount] = useState(0);
  const [pendingPage, setPendingPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [pendingPageSize, setPendingPageSize] = useState(25);
  const [historyPageSize, setHistoryPageSize] = useState(25);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearch = useDebounce(searchTerm, 400);

  // Any filter change invalidates both tabs' current page (server-side filtering/pagination —
  // see app/api/indent-approval/route.ts's pfms_indent_approval_page/_counts RPCs).
  useEffect(() => {
    setPendingPage(1);
    setHistoryPage(1);
  }, [debouncedSearch, locationFilter, indentFilter, statusFilter]);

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
      statusFilter,
      role: role || "",
      records: recordsAccess || "",
    });
    fetch(`/api/indent-approval?${qs}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) return;
        if (activeTab === "pending") setPendingRows(json.data);
        else setHistoryRows(json.data);
        setPendingCount(json.pendingCount || 0);
        setHistoryCount(json.historyCount || 0);
      })
      .catch((e) => {
        if (e.name !== "AbortError") console.error("Fetch error:", e);
      })
      .finally(() => setIsLoading(false));
    return () => controller.abort();
  }, [activeTab, pendingPage, historyPage, pendingPageSize, historyPageSize, debouncedSearch, locationFilter, indentFilter, statusFilter, role, recordsAccess, refreshNonce]);

  // Bumps refreshNonce to re-fetch the active tab + both counts after a create/update —
  // kept async (not awaited by its effect) so callers can still `await fetchData()`.
  const fetchData = async () => {
    setRefreshNonce((n) => n + 1);
  };

  // Column show/hide, persisted per tab (see sql-queries/STAGE_UI_PERFORMANCE_PATTERN.md section 1).
  const pendingColumnPanel = useColumnVisibility("pfms_indent_approval_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_indent_approval_cols_history", HISTORY_COLUMNS);
  const columnPanel = activeTab === "pending" ? pendingColumnPanel : historyColumnPanel;
  const visiblePendingColumnsList = useMemo(
    () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
    [pendingColumnPanel.visible]
  );
  const visibleHistoryColumnsList = useMemo(
    () => HISTORY_COLUMNS.filter((c) => historyColumnPanel.visible[c.key] !== false),
    [historyColumnPanel.visible]
  );
  const [filterDialogOpen, setFilterDialogOpen] = useState(false);
  const activeFilterCount = (indentFilter !== "no_filter" ? 1 : 0) +
    (locationFilter !== "All" ? 1 : 0) +
    (activeTab === "history" && statusFilter !== "all" ? 1 : 0);

  const toggleRecord = (record: any) => {
    setSelectedRecords((prev) =>
      prev.includes(record.id) ? prev.filter((x) => x !== record.id) : [...prev, record.id]
    );
    setSelectedRecordsMap((prev) => {
      const next = new Map(prev);
      if (next.has(record.id)) next.delete(record.id);
      else next.set(record.id, record);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedRecords.length === pendingRows.length) {
      setSelectedRecords([]);
      setSelectedRecordsMap(new Map());
    } else {
      setSelectedRecords(pendingRows.map((r) => r.id));
      setSelectedRecordsMap(new Map(pendingRows.map((r) => [r.id, r])));
    }
  };

  useEffect(() => {
    if (selectedRecords.length > 0) {
      const first = selectedRecordsMap.get(selectedRecords[0]);
      if (first) {
        setApprovalForm((prev) => ({
          ...prev,
          approvedQty: selectedRecords.length === 1 ? (first?.data.quantity ?? "") : "",
          status: "approved",
        }));
      }
    }
  }, [selectedRecords, selectedRecordsMap]);

  const updateLineItem = (id: string, field: string, value: string) => {
    setLineItemsData(prev => ({
      ...prev,
      [id]: { ...prev[id], [field]: value }
    }));
  };

  const submitToSheet = async (recordsToSubmit: any[], approvalData: any) => {
    try {
      let attachmentUrl = "";
      if (approvalData.attachment) {
        try {
          const fileData = new FormData();
          fileData.append("file", approvalData.attachment);
          fileData.append("folder", "approvals");

          const uploadRes = await fetch("/api/upload-supabase", {
            method: "POST",
            body: fileData
          });
          if (!uploadRes.ok) throw new Error(`Upload failed with status ${uploadRes.status}`);
          const uploadJson = await uploadRes.json();
          if (uploadJson.success && uploadJson.url) {
            attachmentUrl = uploadJson.url;
          } else {
            throw new Error(uploadJson.error || "Upload failed");
          }
        } catch (error) {
          console.error("Image processing error:", error);
          alert("Attachment upload failed. Proceeding without attachment.");
        }
      }

      const res = await fetch("/api/indent-approval", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "insertApproval",
          recordsToSubmit,
          approvalData: {
            status: approvalData.status,
            remarks: approvalData.remarks,
            approvedBy: "System",
            attachment: attachmentUrl,
            lineData: approvalData.lineData
          }
        }),
      });

      const result = await res.json();
      if (result.success) {
        invalidateSidebarCounts();
        fetchData();
      } else {
        throw new Error(result.error || "Approval failed");
      }
    } catch (e: any) {
      console.error("Error submitting Stage 2 data:", e);
      alert("Submission failed: " + (e.message || "Check console."));
    }
  };

  const handleBulkApprove = async () => {
    const recordsToProcess = selectedRecords
      .map((id) => selectedRecordsMap.get(id))
      .filter((r) => r !== undefined);

    if (recordsToProcess.length === 0) return;

    setIsSubmitting(true);
    await submitToSheet(recordsToProcess, { ...approvalForm, lineData: lineItemsData });
    setIsSubmitting(false);

    setSelectedRecords([]);
    setSelectedRecordsMap(new Map());
    setApprovalForm({
      status: "",
      approvedQty: "",
      vendorType: "",
      remarks: "",
      attachment: null,
    });
    setIsModalOpen(false);
    setLineItemsData({});
  };

  const selectedItems = selectedRecords
    .map((id) => selectedRecordsMap.get(id))
    .filter((r) => r !== undefined);

  const isFormValid = true;

  const handleOpenApprovalModal = () => {
    const unregistered = selectedItems.filter(
      (r) => !registeredItemNames.has((r.data.itemName || "").trim().toLowerCase())
    );
    if (unregistered.length > 0) {
      const names = Array.from(new Set(unregistered.map((r) => r.data.itemName))).join(", ");
      toast.error("Can't approve — item(s) not in Item Master", {
        description: `Fix or add these first (see the red rows in Pending): ${names}`,
      });
      return;
    }

    const newItems = selectedItems.filter((r) => isNewItem(r.data.itemName || ""));
    if (newItems.length > 0) {
      const distinctNames = Array.from(new Set(newItems.map((r) => (r.data.itemName || "").trim())));
      setNewItemsToResolve(
        distinctNames.map((itemName) => ({
          itemName,
          category: categoryByName.get(itemName.toLowerCase()) || "",
          purchaser: "",
        }))
      );
      setOpenResolveNewItemModal(true);
      return;
    }

    setIsModalOpen(true);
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
                <Badge variant="secondary" className={cn(
                  "px-2.5 py-0.5 font-extrabold rounded-full text-xs min-w-[24px] text-center border-none transition-all",
                  activeTab === "pending" ? "bg-white text-red-600 shadow-xs" : "bg-red-100 text-red-700"
                )}>
                  {pendingCount}
                </Badge>
              </TabsTrigger>
              <TabsTrigger
                value="history"
                className="text-sm sm:text-base py-1.5 px-2.5 sm:py-2 sm:px-4 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-md flex items-center gap-2 sm:gap-3 transition-all cursor-pointer text-slate-700"
              >
                <History className="w-5 h-5 opacity-80 shrink-0" />
                <span className="font-bold">History</span>
                <Badge variant="secondary" className={cn(
                  "px-2.5 py-0.5 font-bold rounded-full text-xs min-w-[24px] text-center border-none transition-all",
                  activeTab === "history" ? "bg-white text-emerald-600 shadow-xs" : "bg-green-100 text-green-800"
                )}>
                  {historyCount}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
              <Input
                placeholder="Search by Indent No, Item Name..."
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

            {selectedRecords.length > 0 && activeTab === "pending" && (
              <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto">
                <Button
                  onClick={handleOpenApprovalModal}
                  className="h-9 px-3 gap-1.5 bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-medium transition-colors"
                >
                  <Send className="w-4 h-4" />
                  Submit Approval ({selectedRecords.length})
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
                      {locationFilterOptions.map((loc) => (
                        <SelectItem key={loc} value={loc}>{loc}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {activeTab === "history" && (
                  <div className="space-y-1.5">
                    <label className="text-sm font-semibold text-slate-700">Status</label>
                    <Select value={statusFilter} onValueChange={(val) => setStatusFilter(val as any)}>
                      <SelectTrigger className="w-full border-input bg-card">
                        <SelectValue placeholder="All" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All</SelectItem>
                        <SelectItem value="approved">Approved</SelectItem>
                        <SelectItem value="rejected">Rejected</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t px-5 py-3">
                <button
                  type="button"
                  onClick={() => {
                    setIndentFilter("no_filter");
                    setLocationFilter("All");
                    setStatusFilter("all");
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

        {/* ---------- PENDING ---------- */}
        <TabsContent value="pending" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
          <IndentApprovalPending
            pending={pendingRows}
            selectedRecords={selectedRecords}
            toggleRecord={toggleRecord}
            toggleAll={toggleAll}
            columns={visiblePendingColumnsList}
            registeredItemNames={registeredItemNames}
            onFixItem={handleOpenFixItem}
            page={pendingPage}
            pageSize={pendingPageSize}
            totalCount={pendingCount}
            onPageChange={setPendingPage}
            onPageSizeChange={(s) => { setPendingPageSize(s); setPendingPage(1); }}
            loading={isLoading && activeTab === "pending"}
          />
        </TabsContent>

        {/* ---------- HISTORY ---------- */}
        <TabsContent value="history" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
          <IndentApprovalHistory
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

      {/* ------------------- APPROVAL MODAL ------------------- */}
      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-4xl max-h-[85vh] sm:max-h-[90vh] flex flex-col p-0 overflow-hidden border-none shadow-2xl rounded-xl border border-indigo-150">
          <div className="shrink-0 bg-gradient-to-r from-slate-900 to-indigo-950 px-4 sm:px-6 py-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 ">
              <div className="p-2 bg-white/10 rounded-lg">
                <UserCheck className="w-5 h-5 text-white" />
              </div>
              <div>
                <DialogTitle className="text-white text-lg font-bold leading-none">
                  Bulk Approval
                </DialogTitle>
                <p className="text-slate-400 text-xs mt-1">
                  Processing {selectedRecords.length} selected indent{selectedRecords.length > 1 ? "s" : ""}
                </p>
              </div>
            </div>
            <Badge variant="secondary" className="bg-white/10 text-white border-white/20 px-3 py-1">
              Final Review
            </Badge>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 sm:space-y-8 bg-slate-50/30">
            {/* Selected items summary */}
            <div className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-slate-500" />
                  <span className="text-sm font-bold text-slate-700 uppercase tracking-tight">Active Items</span>
                </div>
                <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full border border-indigo-100">
                  {selectedItems.length} records to update
                </span>
              </div>

              <div className="border border-indigo-100 rounded-xl overflow-hidden bg-white shadow-xs">
                <div className="max-h-[220px] overflow-y-auto overflow-x-auto scrollbar-thin scrollbar-thumb-indigo-100">
                  <Table>
                    <TableHeader className="bg-indigo-50/50 sticky top-0 z-10 border-b border-indigo-100">
                      <TableRow className="hover:bg-transparent border-b border-indigo-100">
                        <TableHead className="w-[120px] h-10 px-4 text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Indent ID</TableHead>
                        <TableHead className="max-w-[280px] min-w-[200px] h-10 px-4 text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest">Item Description</TableHead>
                        <TableHead className="w-[80px] h-10 px-4 text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest text-center">Req. Qty</TableHead>
                        <TableHead className="w-[120px] h-10 px-4 text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest text-center">Status</TableHead>
                        <TableHead className="w-[120px] h-10 px-4 text-[10px] font-extrabold text-indigo-950 uppercase tracking-widest text-center">Vendor Type</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {selectedItems.map((item) => (
                        <TableRow
                          key={item.id}
                          className="transition-all border-b border-indigo-50 last:border-0 odd:bg-white even:bg-indigo-50/10 hover:bg-indigo-50/20"
                        >
                          <TableCell className="py-3 px-4 font-mono text-xs font-bold text-indigo-950">{item.data.indentNumber}</TableCell>
                          <TableCell className="py-3 px-4 text-slate-600 text-xs font-semibold max-w-[280px] break-words whitespace-normal leading-relaxed">{item.data.itemName}</TableCell>
                          <TableCell className="py-2 px-4 text-center">
                            <div className="flex flex-col items-center gap-1">
                              <Input
                                type="number"
                                className="h-8 w-20 text-center text-xs font-bold border-indigo-200 focus-visible:ring-indigo-500 focus-visible:border-indigo-500"
                                value={lineItemsData[item.id]?.approvedQty || ""}
                                onChange={(e) => setLineItemsData(prev => ({
                                  ...prev,
                                  [item.id]: { ...prev[item.id], approvedQty: e.target.value }
                                }))}
                              />
                            </div>
                          </TableCell>
                          <TableCell className="p-2">
                            <div className="flex bg-indigo-50/40 rounded-lg p-0.5 border border-indigo-100">
                              <button
                                type="button"
                                onClick={() => updateLineItem(item.id, "status", "approved")}
                                className={cn(
                                  "flex-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-all cursor-pointer",
                                  lineItemsData[item.id]?.status === "approved"
                                    ? "bg-white text-emerald-700 shadow-xs border border-emerald-100"
                                    : "text-slate-500 hover:text-indigo-600"
                                )}
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => updateLineItem(item.id, "status", "rejected")}
                                className={cn(
                                  "flex-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-all cursor-pointer",
                                  lineItemsData[item.id]?.status === "rejected"
                                    ? "bg-white text-rose-700 shadow-xs border border-rose-100"
                                    : "text-slate-500 hover:text-rose-600"
                                )}
                              >
                                Reject
                              </button>
                            </div>
                          </TableCell>
                          <TableCell className="py-2 px-4 text-center">
                            <Select
                              value={lineItemsData[item.id]?.vendorType || ""}
                              onValueChange={(v) => setLineItemsData(prev => ({
                                ...prev,
                                [item.id]: { ...prev[item.id], vendorType: v }
                              }))}
                            >
                              <SelectTrigger className="h-8 w-28 text-[10px] font-bold border-indigo-150 shadow-xs capitalize bg-white text-slate-700 focus:ring-indigo-500">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="regular" className="text-[10px] font-bold">Regular Vendor</SelectItem>
                                <SelectItem value="new vendor" className="text-[10px] font-bold">New Vendor</SelectItem>
                              </SelectContent>
                            </Select>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleBulkApprove();
              }}
              className="space-y-6"
            >
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="md:col-span-2 space-y-6">
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-bold text-indigo-900 uppercase tracking-wider ml-1">
                      Final Remarks {approvalForm.status === "rejected" && <span className="text-rose-500">*</span>}
                    </Label>
                    <Textarea
                      placeholder="Enter detailed approval/rejection notes..."
                      className="bg-white border-indigo-150 shadow-xs resize-none min-h-[90px] focus-visible:ring-indigo-500"
                      value={approvalForm.remarks}
                      onChange={(e) => setApprovalForm((p) => ({ ...p, remarks: e.target.value }))}
                      required={approvalForm.status === "rejected"}
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-4 border-t border-indigo-100">
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full sm:w-auto px-6 h-11 font-bold text-slate-400 hover:text-indigo-700 border border-transparent hover:border-indigo-100 hover:bg-indigo-50/30 transition-all rounded-lg"
                  onClick={() => {
                    setIsModalOpen(false);
                    setSelectedRecords([]);
                    setSelectedRecordsMap(new Map());
                  }}
                >
                  Discard Changes
                </Button>

                <Button
                  type="submit"
                  className={`w-full sm:w-auto px-10 h-11 rounded-lg font-bold shadow-md transition-all active:scale-[0.98] ${approvalForm.status === "rejected"
                    ? "bg-rose-600 hover:bg-rose-700 shadow-rose-200/50"
                    : "bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white shadow-md shadow-indigo-200"
                    }`}
                  disabled={!isFormValid || isSubmitting}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Processing Request...
                    </>
                  ) : (
                    <div className="flex items-center gap-2">
                      {approvalForm.status === "rejected" ? <XCircle className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                      <span>{approvalForm.status === "rejected" ? "Reject Selection" : "Complete Approval"}</span>
                    </div>
                  )}
                </Button>
              </div>
            </form>
          </div>
        </DialogContent>
      </Dialog>

      {/* Admin: Edit History record modal */}
      <Dialog open={openEditModal} onOpenChange={setOpenEditModal}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md max-h-[85vh] flex flex-col p-4 sm:p-6 bg-white">
          <DialogHeader className="shrink-0">
            <DialogTitle className="text-indigo-950">
              Edit Indent — {editingRecord?.data?.indentNumber}
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto space-y-4 py-2 pr-1 -mr-1">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">Category</Label>
              <Combobox
                options={categoryOptions}
                value={editFormData.category}
                onChange={(val) =>
                  setEditFormData((prev) => ({ ...prev, category: val, itemName: "", itemCode: "" }))
                }
                placeholder="Select category"
                searchPlaceholder="Search category..."
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">Item Name</Label>
              <Combobox
                options={
                  editFormData.category
                    ? getItemsByCategory(editFormData.category).map((i) => i.itemName)
                    : []
                }
                value={editFormData.itemName}
                onChange={(val) => {
                  const selectedItem = dropdownData.find(
                    (d) => d.category === editFormData.category && d.itemName === val
                  );
                  setEditFormData((prev) => ({
                    ...prev,
                    itemName: val,
                    itemCode: selectedItem?.itemCode || "",
                  }));
                }}
                placeholder={editFormData.category ? "Select item" : "Select category first"}
                searchPlaceholder="Search item..."
                disabled={!editFormData.category}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">Item Code</Label>
              <Input
                type="text"
                placeholder="Auto-filled"
                value={editFormData.itemCode}
                readOnly
                className="h-9 text-sm bg-slate-50 font-mono"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700">Warehouse Location</Label>
                <Select
                  value={editFormData.warehouseLocation}
                  onValueChange={(val) => setEditFormData((prev) => ({ ...prev, warehouseLocation: val }))}
                >
                  <SelectTrigger className="h-9 text-sm">
                    <SelectValue placeholder="Select warehouse" />
                  </SelectTrigger>
                  <SelectContent>
                    {warehouseOptions.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700">Approved Qty</Label>
                <Input
                  type="number"
                  step="1"
                  value={editFormData.approvedQty}
                  onChange={(e) => setEditFormData((prev) => ({ ...prev, approvedQty: e.target.value }))}
                  className="h-9 text-sm"
                />
              </div>
            </div>
          </div>
          <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpenEditModal(false)} disabled={isSavingEdit} className="w-full sm:w-auto">
              Cancel
            </Button>
            <Button
              onClick={handleSaveEditHistory}
              disabled={isSavingEdit}
              className="w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              {isSavingEdit ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pending: re-map an indent raised (automatically, from OTP) for an item that isn't
          in Item Master yet, to a real registered item — blocks Submit Approval until done,
          see handleOpenApprovalModal / the red rows in IndentApprovalPending. */}
      <Dialog open={openFixItemModal} onOpenChange={setOpenFixItemModal}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md max-h-[85vh] flex flex-col p-4 sm:p-6 bg-white">
          <DialogHeader className="shrink-0">
            <DialogTitle className="text-indigo-950">
              Fix Item — {fixingRecord?.data?.indentNumber}
            </DialogTitle>
            <p className="text-xs text-slate-500">
              "{fixingRecord?.data?.itemName}" isn't registered in Item Master yet. Either add it
              there first (Master &rarr; Items), or pick the correct, already-registered item below.
            </p>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto space-y-4 py-2 pr-1 -mr-1">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">Category</Label>
              <Combobox
                options={categoryOptions}
                value={fixFormData.category}
                onChange={(val) =>
                  setFixFormData((prev) => ({ ...prev, category: val, itemName: "", itemCode: "" }))
                }
                placeholder="Select category"
                searchPlaceholder="Search category..."
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">Item Name</Label>
              <Combobox
                options={
                  fixFormData.category
                    ? getItemsByCategory(fixFormData.category).map((i) => i.itemName)
                    : []
                }
                value={fixFormData.itemName}
                onChange={(val) => {
                  const selectedItem = dropdownData.find(
                    (d) => d.category === fixFormData.category && d.itemName === val
                  );
                  setFixFormData((prev) => ({
                    ...prev,
                    itemName: val,
                    itemCode: selectedItem?.itemCode || "",
                  }));
                }}
                placeholder={fixFormData.category ? "Select item" : "Select category first"}
                searchPlaceholder="Search item..."
                disabled={!fixFormData.category}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">Item Code</Label>
              <Input
                type="text"
                placeholder="Auto-filled"
                value={fixFormData.itemCode}
                readOnly
                className="h-9 text-sm bg-slate-50 font-mono"
              />
            </div>
          </div>
          <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpenFixItemModal(false)} disabled={isSavingFix} className="w-full sm:w-auto">
              Cancel
            </Button>
            <Button
              onClick={handleSaveFixItem}
              disabled={isSavingFix || !fixFormData.itemName}
              className="w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              {isSavingFix ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
              Save &amp; Re-map
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Resolve one or more "New" items (registered in lto_items, item_code still blank)
          blocking the current Submit Approval attempt — pick Category + Purchaser per item,
          Item Code gets generated server-side on save (see handleSaveResolveNewItems /
          app/api/indent-approval/route.ts's "resolveNewItem" action). */}
      <Dialog open={openResolveNewItemModal} onOpenChange={setOpenResolveNewItemModal}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-lg max-h-[85vh] flex flex-col p-4 sm:p-6 bg-white">
          <DialogHeader className="shrink-0">
            <DialogTitle className="text-indigo-950">
              Resolve New Item{newItemsToResolve.length > 1 ? "s" : ""}
            </DialogTitle>
            <p className="text-xs text-slate-500">
              {newItemsToResolve.length > 1 ? "These items are" : "This item is"} new — synced in with just a
              name, no Item Code yet. Confirm the Category and pick a Purchaser for{" "}
              {newItemsToResolve.length > 1 ? "each" : "it"}; an Item Code will be generated automatically.
            </p>
          </DialogHeader>
          <div className="flex-1 space-y-4 py-2 overflow-y-auto pr-1 -mr-1">
            {newItemsToResolve.map((row) => (
              <div key={row.itemName} className="space-y-3 p-3 rounded-lg border border-indigo-100 bg-indigo-50/20">
                <p className="text-sm font-semibold text-slate-800 break-words">{row.itemName}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-slate-700">Category</Label>
                    <Input
                      value={row.category}
                      onChange={(e) => updateResolveField(row.itemName, "category", e.target.value)}
                      placeholder="e.g. SAFETY ITEM"
                      className="h-9 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-slate-700">Purchaser</Label>
                    <Select
                      value={row.purchaser}
                      onValueChange={(val) => updateResolveField(row.itemName, "purchaser", val)}
                    >
                      <SelectTrigger className="h-9 text-sm">
                        <SelectValue placeholder="Select purchaser" />
                      </SelectTrigger>
                      <SelectContent>
                        {purchaserOptions.map((option) => (
                          <SelectItem key={option} value={option}>
                            {option}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpenResolveNewItemModal(false)} disabled={isSavingResolve} className="w-full sm:w-auto">
              Cancel
            </Button>
            <Button
              onClick={handleSaveResolveNewItems}
              disabled={isSavingResolve}
              className="w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              {isSavingResolve ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
              Generate Code &amp; Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
