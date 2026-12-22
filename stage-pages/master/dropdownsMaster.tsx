"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useAuth } from "@/lib/auth-context";
import { invalidateIndentDropdowns } from "@/lib/indent-dropdowns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Plus,
  Trash2,
  Search,
  Loader2,
  X,
  FileSpreadsheet,
  Users,
  Settings,
  UserCheck,
  Clock,
  Timer,
  UserCircle2,
  CalendarOff,
  Pencil,
  ChevronsUpDown,
  Check,
  ChevronLeft,
  ChevronRight
} from "lucide-react";
import { toast } from "sonner";
import { cn, minutesToDHM, dhmToMinutes, formatDurationShort } from "@/lib/utils";

const DROPDOWN_COLUMNS = [
  { key: "Created By", label: "Created By", fieldName: "createdByOptions" },
  { key: "Wharehouse", label: "Warehouse", fieldName: "warehouseOptions" },
  { key: "UOM", label: "UOM", fieldName: "uomOptions" },
  { key: "Payment Terms (Stage3)", label: "Payment Terms (Stage 3)", fieldName: "paymentTermsOptions" },
  { key: "Approved By", label: "Approved By", fieldName: "approvedByOptions" },
  { key: "Transporter", label: "Transporter", fieldName: "transporterOptions" },
  { key: "Purchaser", label: "Purchaser", fieldName: "purchaserOptions" },
  { key: "Accounts", label: "Accounts", fieldName: "accountsOptions" },
  { key: "Engineers", label: "Engineers", fieldName: "engineersOptions" },
  { key: "Responsible Person", label: "Responsible Person", fieldName: "responsiblePersonOptions" },
  { key: "QC-Checklist", label: "QC Checklist", fieldName: "qcChecklistOptions" },
  { key: "Reject Type (QC)", label: "Reject Type (QC)", fieldName: "rejectTypeQcOptions" },
];



// Per sub-stage header copy — the tab bar (and its icons/labels) used to carry this; now the
// sidebar's Master group shows which section you're in, so the header just names it instead.
const TAB_META: Record<string, { title: string; description: string; icon: typeof Settings }> = {
  dropdowns: { title: "Dropdown Fields", description: "Manage the option lists used across every stage's forms", icon: Settings },
  items: { title: "Items Master", description: "Add, edit and track the shared item catalog", icon: FileSpreadsheet },
  vendors: { title: "Vendors Master", description: "Add, edit and track registered vendors", icon: Users },
  responsible: { title: "Stage Master", description: "Set turnaround time and responsible persons per stage", icon: UserCheck },
  holidays: { title: "Holidays", description: "Non-working days excluded from TAT calculations", icon: CalendarOff },
};

interface ItemRecord {
  id: string;
  itemCode: string;
  category: string;
  itemName: string;
  purchaser?: string;
  commonItemName?: string;
  gstPercent?: number | null;
  hsnCode?: string;
  srnRequired?: boolean;
}

// Items Master list: fetched 5 pages at a time (100 rows/block) and cached briefly, same
// approach as Lead-To-Order-Supabase-New's own Master > Items list (src/pages/Master/Items.jsx)
// — moving between nearby pages, or clearing a search back to one already seen, doesn't hit
// the DB again. Module-level (not component state) so it survives switching sub-stage tabs.
const ITEMS_PAGE_SIZE = 20;
const ITEMS_PAGES_PER_BLOCK = 5;
const ITEMS_BLOCK_TTL_MS = 2 * 60 * 1000;
const itemsBlockCache = new Map<string, { at: number; rows: ItemRecord[]; count: number }>();

// Type-to-filter picker for a long options list (Item/Vendor Master can run into the
// thousands) — filters client-side against the already-fetched `options` array, but only
// ever renders the first SEARCH_SELECT_RENDER_LIMIT matches, so the popup never has to mount
// thousands of rows at once the way a plain <select> or an unbounded Command list would.
const SEARCH_SELECT_RENDER_LIMIT = 50;

function SearchSelect({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder,
}: {
  options: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  searchPlaceholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
    return base.slice(0, SEARCH_SELECT_RENDER_LIMIT);
  }, [options, search]);

  const selected = options.find((o) => o.id === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn(
            "h-9 flex-grow justify-between text-xs font-semibold border-[#c3cedb]",
            !selected && "text-[#64748b] font-medium"
          )}
        >
          <span className="truncate">{selected ? selected.label : placeholder}</span>
          <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0">
        <Command shouldFilter={false}>
          <CommandInput placeholder={searchPlaceholder} value={search} onValueChange={setSearch} className="text-xs" />
          <CommandList>
            <CommandEmpty className="py-3 px-4 text-xs text-[#64748b]">No match — try a different search.</CommandEmpty>
            <CommandGroup>
              {filtered.map((o) => (
                <CommandItem
                  key={o.id}
                  value={o.id}
                  onSelect={() => {
                    onChange(o.id);
                    setOpen(false);
                  }}
                  className="text-xs"
                >
                  <Check className={cn("mr-2 h-3.5 w-3.5", value === o.id ? "opacity-100" : "opacity-0")} />
                  <span className="truncate">{o.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            {options.length > filtered.length && (
              <div className="px-3 py-1.5 text-[10.5px] text-[#8a9bb0] border-t border-[#eaf0f5]">
                Showing {filtered.length} of {options.length} — keep typing to narrow it down.
              </div>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

interface VendorRecord {
  id: string;
  vendorCode: string;
  vendorName: string;
  gstNumber: string;
  contactNumber: string;
  emailId: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

// Maps the URL sub-stage slug (see lib/constants.ts MASTER_SUB_STAGES, and the
// app/stages/master/[substage] route) to this component's internal tab value. Only
// "stage-master" differs from its tab value ("responsible", kept as-is since it's also the
// addDropdownOption-less "Stage Master"/TAT config section's existing internal name).
const SUBSTAGE_TO_TAB: Record<string, string> = {
  dropdowns: "dropdowns",
  items: "items",
  vendors: "vendors",
  "stage-master": "responsible",
  holidays: "holidays",
};

// Tab value -> /api/dropdowns?section=... value for that tab's lazy fetch (see fetchSection).
// "items" isn't here — it has its own dedicated search/pagination/cache fetch (fetchItemsPage).
const SUBSTAGE_SECTION: Record<string, string> = {
  dropdowns: "dropdowns",
  vendors: "vendors",
  responsible: "responsible",
  holidays: "holidays",
};

export default function DropdownsMaster({ substage }: { substage?: string }) {
  const { role, fullName, isLoading: authLoading } = useAuth();
  const [data, setData] = useState<any>({});
  const [isLoading, setIsLoading] = useState(true);
  // Which sub-stages' data has already been fetched at least once — drives the lazy,
  // per-sub-stage fetching below (each sub-stage's section is only requested the first
  // time it's actually opened, not all five up front on page load).
  const [loadedSections, setLoadedSections] = useState<Set<string>>(new Set());

  // The sidebar's Master sub-nav (see components/sidebar.tsx) now owns navigation between
  // these sections — each is its own bookmarkable route. activeTab just mirrors whichever
  // sub-route is currently mounted; there's no more in-page tab bar to click.
  const [activeTab, setActiveTab] = useState<string>(SUBSTAGE_TO_TAB[substage || "dropdowns"] || "dropdowns");
  useEffect(() => {
    if (substage && SUBSTAGE_TO_TAB[substage]) setActiveTab(SUBSTAGE_TO_TAB[substage]);
  }, [substage]);

  // Search terms
  const [dropdownTableSearch, setDropdownTableSearch] = useState("");
  // Items Master search: raw input updates instantly (for a responsive text box), the
  // debounced value is what actually triggers a server fetch (see fetchItemsPage below) —
  // same split as Lead-To-Order-Supabase-New's own Master > Items list.
  const [itemsSearchInput, setItemsSearchInput] = useState("");
  const [itemsSearch, setItemsSearch] = useState("");
  const [vendorsSearch, setVendorsSearch] = useState("");
  const [responsibleSearch, setResponsibleSearch] = useState("");
  const [holidaySearch, setHolidaySearch] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setItemsSearch(itemsSearchInput.trim()), 400);
    return () => clearTimeout(timer);
  }, [itemsSearchInput]);

  // Modals for Responsible Persons, Items & Vendors
  const [openRespModal, setOpenRespModal] = useState(false);
  const [editingResp, setEditingResp] = useState({
    id: "",
    stageName: "",
    days: 0,
    hours: 0,
    minutes: 60,
    responsiblePersons: [] as string[],
  });
  const [isSavingResp, setIsSavingResp] = useState(false);
  const [itemsPage, setItemsPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(ITEMS_PAGE_SIZE);
  const [itemsTotalCount, setItemsTotalCount] = useState(0);
  const [isItemsLoading, setIsItemsLoading] = useState(true);
  const [itemCategoryOptions, setItemCategoryOptions] = useState<string[]>([]);
  const itemCategoriesLoadedRef = useRef(false);
  const [vendorsPage, setVendorsPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Add Dropdown Value modal
  const [openDropdownModal, setOpenDropdownModal] = useState(false);
  const [newDropdownValue, setNewDropdownValue] = useState({ category: "", value: "" });
  const [isSavingDropdownValue, setIsSavingDropdownValue] = useState(false);

  // Modals for Items & Vendors
  const [openItemModal, setOpenItemModal] = useState(false);
  const [newItem, setNewItem] = useState({ itemCode: "", category: "", itemName: "", purchaser: "", commonItemName: "", gstPercent: "18", hsnCode: "", srnRequired: "no" });
  const [addItemError, setAddItemError] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [manualCategory, setManualCategory] = useState("");
  const [previewedItemCode, setPreviewedItemCode] = useState("");
  const [isPreviewingItemCode, setIsPreviewingItemCode] = useState(false);

  // Edit Item Modal
  const [openEditItemModal, setOpenEditItemModal] = useState(false);
  const [editingItem, setEditingItem] = useState({ id: "", itemCode: "", category: "", itemName: "", purchaser: "", commonItemName: "", gstPercent: "18", hsnCode: "", srnRequired: "no" });
  const [editSelectedCategory, setEditSelectedCategory] = useState("");
  const [editManualCategory, setEditManualCategory] = useState("");
  const [isSavingItem, setIsSavingItem] = useState(false);

  const [openVendorModal, setOpenVendorModal] = useState(false);
  const [newVendor, setNewVendor] = useState({ vendorName: "", gstNumber: "", contactNumber: "", emailId: "" });
  const [addVendorError, setAddVendorError] = useState("");
  const [previewedVendorCode, setPreviewedVendorCode] = useState("");
  const [isPreviewingVendorCode, setIsPreviewingVendorCode] = useState(false);

  // Edit Vendor Modal
  const [openEditVendorModal, setOpenEditVendorModal] = useState(false);
  const [editingVendor, setEditingVendor] = useState({ id: "", vendorCode: "", vendorName: "", gstNumber: "", contactNumber: "", emailId: "" });
  const [isSavingVendor, setIsSavingVendor] = useState(false);

  // Modal for Holidays (add/edit)
  const [openHolidayModal, setOpenHolidayModal] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState({ id: "", date: "", name: "" });
  const [isSavingHoliday, setIsSavingHoliday] = useState(false);

  // Mismatch-fix tool: item/vendor names used on real indents that don't match anything
  // currently in Master (typos, or names entered before the "select only" restriction).
  // Lets an admin remap every affected indent/negotiation row to a real Master entry in one go.
  const [openMismatchModal, setOpenMismatchModal] = useState<"items" | "vendors" | null>(null);
  const [mismatchData, setMismatchData] = useState<{
    unmatchedItems: { name: string; indentNos: string[]; count: number }[];
    totalUnmatchedItems: number;
    unmatchedVendors: { name: string; indentNos: string[]; count: number }[];
    totalUnmatchedVendors: number;
  }>({ unmatchedItems: [], totalUnmatchedItems: 0, unmatchedVendors: [], totalUnmatchedVendors: 0 });
  // Full item catalog (id/code/category/name only) for the remap picker's "map to" search —
  // the Items tab's own `data.items` is just the current paginated page, so this tool needs
  // its own full list, fetched only when it's actually opened (see fetchMismatchReport).
  const [mismatchItemOptions, setMismatchItemOptions] = useState<ItemRecord[]>([]);
  const [isLoadingMismatch, setIsLoadingMismatch] = useState(false);
  const [remapSelections, setRemapSelections] = useState<Record<string, string>>({});
  const [applyingRemapFor, setApplyingRemapFor] = useState<string | null>(null);

  const fetchMismatchReport = async () => {
    setIsLoadingMismatch(true);
    try {
      const res = await fetch("/api/dropdowns?report=mismatches");
      const json = await res.json();
      if (json.success) {
        setMismatchData({
          unmatchedItems: json.unmatchedItems || [],
          totalUnmatchedItems: json.totalUnmatchedItems ?? (json.unmatchedItems || []).length,
          unmatchedVendors: json.unmatchedVendors || [],
          totalUnmatchedVendors: json.totalUnmatchedVendors ?? (json.unmatchedVendors || []).length,
        });
        setMismatchItemOptions(json.itemOptions || []);
      } else {
        toast.error(json.error || "Failed to load mismatch report");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to load mismatch report");
    } finally {
      setIsLoadingMismatch(false);
    }
  };

  const openMismatchTool = (which: "items" | "vendors") => {
    setOpenMismatchModal(which);
    setRemapSelections({});
    fetchMismatchReport();
  };

  const handleApplyItemRename = async (fromName: string, indentNos: string[]) => {
    const toItemId = remapSelections[fromName];
    if (!toItemId) {
      toast.error("Pick which Item Master entry this should map to first");
      return;
    }
    setApplyingRemapFor(fromName);
    try {
      const res = await fetch("/api/dropdowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "renameItem", fromName, toItemId, indentNos }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(`Fixed ${json.updatedCount} indent${json.updatedCount === 1 ? "" : "s"}`);
        fetchMismatchReport();
      } else {
        toast.error(json.error || "Failed to remap item");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to remap item");
    } finally {
      setApplyingRemapFor(null);
    }
  };

  const handleApplyVendorRename = async (fromName: string, indentNos: string[]) => {
    const toVendorId = remapSelections[fromName];
    if (!toVendorId) {
      toast.error("Pick which Vendor Master entry this should map to first");
      return;
    }
    setApplyingRemapFor(fromName);
    try {
      const res = await fetch("/api/dropdowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "renameVendor", fromName, toVendorId, indentNos }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(`Fixed ${json.updatedCount} negotiation(s), ${json.updatedVendorSlots} vendor slot(s)`);
        fetchMismatchReport();
      } else {
        toast.error(json.error || "Failed to remap vendor");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to remap vendor");
    } finally {
      setApplyingRemapFor(null);
    }
  };

  // Each sub-stage fetches only its own slice of data (see /api/dropdowns?section=... in
  // app/api/dropdowns/route.ts), on demand when it's first opened — not all five combined
  // up front. Once a sub-stage has been loaded its data stays cached in `data`/`loadedSections`
  // across tab switches; only a mutation on that sub-stage (or one that could affect another
  // sub-stage's cached slice, e.g. editing a dropdown option another tab embeds) refetches it.
  const fetchSection = async (tab: string, opts?: { silent?: boolean }) => {
    const section = SUBSTAGE_SECTION[tab];
    if (!section) return;
    if (!opts?.silent) setIsLoading(true);
    try {
      const res = await fetch(`/api/dropdowns?section=${section}&_t=${Date.now()}`);
      const json = await res.json();
      if (json.success && json.data) {
        setData((prev: any) => ({ ...prev, ...json.data }));
        setLoadedSections((prev) => {
          const next = new Set(prev);
          next.add(tab);
          return next;
        });
      } else {
        toast.error("Failed to load data");
      }
    } catch (err: any) {
      console.error(err);
      toast.error("An error occurred loading data");
    } finally {
      if (!opts?.silent) setIsLoading(false);
    }
  };

  // Re-fetch the sub-stage currently on screen after one of its own mutations succeeds.
  const refetchCurrentSection = () => fetchSection(activeTab, { silent: true });

  // Drop a sub-stage's cached data so it's re-fetched next time the user opens it — used
  // when a *different* sub-stage's mutation could have changed data this one also reads
  // (editing the "Purchaser"/"Responsible Person" dropdown option lists on the Dropdown
  // Fields tab also changes what Items/Stage Master embed in their own section payload).
  const invalidateSection = (tab: string) => {
    setLoadedSections((prev) => {
      if (!prev.has(tab)) return prev;
      const next = new Set(prev);
      next.delete(tab);
      return next;
    });
  };

  useEffect(() => {
    if (role?.toUpperCase() === "ADMIN" && !loadedSections.has(activeTab)) {
      fetchSection(activeTab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, activeTab]);

  // Items Master: server-side search + pagination, one 5-page/100-row block fetched and
  // cached at a time (see itemsBlockCache above) — same scheme as Lead-To-Order-Supabase-New's
  // Master > Items list. A stale in-flight fetch (e.g. the user flips pages quickly) is
  // dropped via fetchIdRef so it can't overwrite a newer one's result.
  const itemsFetchIdRef = useRef(0);
  const fetchItemsPage = useCallback(
    async ({ force = false }: { force?: boolean } = {}) => {
      const currentFetchId = ++itemsFetchIdRef.current;
      const block = Math.floor((itemsPage - 1) / ITEMS_PAGES_PER_BLOCK);
      const blockSize = itemsPerPage * ITEMS_PAGES_PER_BLOCK;
      const key = `${itemsSearch.toUpperCase()}|${itemsPerPage}|${block}`;
      const offsetInBlock = ((itemsPage - 1) % ITEMS_PAGES_PER_BLOCK) * itemsPerPage;

      if (force) itemsBlockCache.clear();
      const hit = itemsBlockCache.get(key);
      if (hit && Date.now() - hit.at < ITEMS_BLOCK_TTL_MS) {
        setData((prev: any) => ({ ...prev, items: hit.rows.slice(offsetInBlock, offsetInBlock + itemsPerPage) }));
        setItemsTotalCount(hit.count);
        setIsItemsLoading(false);
        return;
      }

      setIsItemsLoading(true);
      try {
        const from = block * blockSize;
        const to = from + blockSize - 1;
        const params = new URLSearchParams({ section: "items", from: String(from), to: String(to) });
        if (itemsSearch) params.set("search", itemsSearch);
        const res = await fetch(`/api/dropdowns?${params.toString()}`);
        const json = await res.json();
        if (currentFetchId !== itemsFetchIdRef.current) return; // superseded by a newer fetch
        if (json.success && json.data) {
          const rows: ItemRecord[] = json.data.items || [];
          const count = json.data.totalCount || 0;
          itemsBlockCache.set(key, { at: Date.now(), rows, count });
          if (itemsBlockCache.size > 50) {
            const oldestKey = itemsBlockCache.keys().next().value;
            if (oldestKey) itemsBlockCache.delete(oldestKey);
          }
          setData((prev: any) => ({
            ...prev,
            items: rows.slice(offsetInBlock, offsetInBlock + itemsPerPage),
            purchaserOptions: json.data.purchaserOptions,
          }));
          setItemsTotalCount(count);
        } else {
          toast.error("Failed to load items");
        }
      } catch (err) {
        console.error(err);
        toast.error("An error occurred loading items");
      } finally {
        if (currentFetchId === itemsFetchIdRef.current) setIsItemsLoading(false);
      }
    },
    [itemsPage, itemsSearch, itemsPerPage]
  );

  // Clears every cached items block (an add/edit/delete can shift ordering and the total
  // count) and re-fetches whichever page is currently on screen.
  const refreshItemsList = () => fetchItemsPage({ force: true });

  useEffect(() => {
    if (role?.toUpperCase() === "ADMIN" && activeTab === "items") {
      fetchItemsPage();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, activeTab, fetchItemsPage]);

  // Item category options (Add/Edit Item modal dropdown) — fetched once, lazily, the first
  // time either modal opens; independent of the paginated list above since it needs the full
  // set regardless of which page/search is currently showing.
  const fetchItemCategories = async () => {
    if (itemCategoriesLoadedRef.current) return;
    try {
      const res = await fetch("/api/dropdowns?section=item-categories");
      const json = await res.json();
      if (json.success && json.data) {
        setItemCategoryOptions(json.data.categories || []);
        itemCategoriesLoadedRef.current = true;
      }
    } catch (err) {
      console.error("Error fetching item categories:", err);
    }
  };

  // Reset pagination to page 1 on search or rows-per-page change
  useEffect(() => {
    setItemsPage(1);
  }, [itemsSearch, itemsPerPage]);

  useEffect(() => {
    setVendorsPage(1);
  }, [vendorsSearch]);

  // Add Item modal: whichever category the form currently resolves to (dropdown pick, or
  // the manual-entry box when "OTHER" is picked).
  const addItemFinalCategory = selectedCategory === "OTHER" ? manualCategory.trim() : selectedCategory.trim();

  // Live preview of the code this item would get, purely informational (debounced so typing
  // a manual category doesn't fire a request per keystroke). The real code is (re)computed
  // atomically on the server at submit time (see app/api/dropdowns/route.ts's addItem
  // action / generateItemCode) — this preview never reserves or writes anything, so it can't
  // cause or see a duplicate even if someone else saves an item under the same prefix first.
  useEffect(() => {
    if (!openItemModal || !addItemFinalCategory) {
      setPreviewedItemCode("");
      setIsPreviewingItemCode(false);
      return;
    }

    setIsPreviewingItemCode(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/dropdowns?previewItemCode=${encodeURIComponent(addItemFinalCategory)}`);
        const json = await res.json();
        setPreviewedItemCode(json.success ? json.itemCode : "");
      } catch (err) {
        console.error("Error previewing item code:", err);
        setPreviewedItemCode("");
      } finally {
        setIsPreviewingItemCode(false);
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [openItemModal, addItemFinalCategory]);

  // Live preview of the vendor_code the DB trigger would assign (current_max+1), purely
  // informational — same pattern/guarantee as the item-code preview above: the real code is
  // (re)computed atomically on the server at submit time, so this can't cause or see a
  // duplicate even if someone else saves a vendor first.
  useEffect(() => {
    if (!openVendorModal) {
      setPreviewedVendorCode("");
      setIsPreviewingVendorCode(false);
      return;
    }
    setIsPreviewingVendorCode(true);
    (async () => {
      try {
        const res = await fetch("/api/dropdowns?previewVendorCode=1");
        const json = await res.json();
        setPreviewedVendorCode(json.success ? json.vendorCode : "");
      } catch (err) {
        console.error("Error previewing vendor code:", err);
        setPreviewedVendorCode("");
      } finally {
        setIsPreviewingVendorCode(false);
      }
    })();
  }, [openVendorModal]);

  const filteredVendors = useMemo(() => {
    const rawList: VendorRecord[] = data.vendors || [];
    const vendorsList = [...rawList].sort((a, b) =>
      (a.vendorName || "").localeCompare(b.vendorName || "", undefined, { sensitivity: "base" })
    );

    if (!vendorsSearch.trim()) return vendorsList;
    const lower = vendorsSearch.toLowerCase();
    return vendorsList.filter(
      (vendor) =>
        (vendor.vendorCode || "").toLowerCase().includes(lower) ||
        (vendor.vendorName || "").toLowerCase().includes(lower)
    );
  }, [data.vendors, vendorsSearch]);

  const filteredHolidays = useMemo(() => {
    const list = data.holidays || [];
    const search = holidaySearch.toLowerCase().trim();
    if (!search) return list;
    return list.filter(
      (h: any) =>
        (h.name || "").toLowerCase().includes(search) ||
        (h.day || "").toLowerCase().includes(search) ||
        (h.date || "").toLowerCase().includes(search)
    );
  }, [data.holidays, holidaySearch]);

  const getFilteredOptions = (fieldName: string) => {
    const list: string[] = data[fieldName] || [];
    const search = dropdownTableSearch.trim();
    if (!search) return list;
    return list.filter((opt) => opt.toLowerCase().includes(search.toLowerCase()));
  };

  // Zips each category's (filtered) option list into ragged table rows — column/row shape
  // mirrors LTO's own Dropdown Master table (ptr: Lead-To-Order-Supabase-New/src/pages/Master/Dropdowns.jsx).
  const dropdownTableRows = useMemo(() => {
    const columnsData = DROPDOWN_COLUMNS.map((col) => getFilteredOptions(col.fieldName));
    const maxRows = Math.max(0, ...columnsData.map((c) => c.length));
    return Array.from({ length: maxRows }, (_, i) =>
      Object.fromEntries(DROPDOWN_COLUMNS.map((col, ci) => [col.key, columnsData[ci][i]]))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, dropdownTableSearch]);

  // Pagination Computations
  // Items Master is server-paginated — data.items IS the current page already (see
  // fetchItemsPage), so there's no client-side slicing left to do here.
  const totalItemsPages = Math.ceil(itemsTotalCount / itemsPerPage) || 1;

  const totalVendorsPages = Math.ceil(filteredVendors.length / pageSize) || 1;
  const paginatedVendors = useMemo(() => {
    const start = (vendorsPage - 1) * pageSize;
    return filteredVendors.slice(start, start + pageSize);
  }, [filteredVendors, vendorsPage]);

  // Actions - Options
  const handleAddOption = async () => {
    const column = newDropdownValue.category;
    const val = newDropdownValue.value.trim();
    if (!column) {
      toast.error("Please select a category");
      return;
    }
    if (!val) {
      toast.error("Please enter a value");
      return;
    }

    // Duplicate Check
    const colConfig = DROPDOWN_COLUMNS.find((c) => c.key === column);
    if (colConfig) {
      const existingOptions: string[] = data[colConfig.fieldName] || [];
      const isDuplicate = existingOptions.some(
        (opt) => opt.trim().toLowerCase() === val.toLowerCase()
      );
      if (isDuplicate) {
        toast.warning(`Option "${val}" already exists in "${colConfig.label}".`);
        return;
      }
    }

    setIsSavingDropdownValue(true);
    try {
      const res = await fetch("/api/dropdowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "addDropdownOption",
          column,
          value: val,
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(`Option added to "${column}" successfully`);
        setNewDropdownValue({ category: "", value: "" });
        setOpenDropdownModal(false);
        refetchCurrentSection();
        // Purchaser options are embedded in every items-page fetch response (see
        // fetchItemsPage) — drop the cached blocks so the next one picks up the change.
        if (column === "Purchaser") itemsBlockCache.clear();
        if (column === "Responsible Person") invalidateSection("responsible");
      } else {
        toast.error(json.error || "Failed to add option");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to add option");
    } finally {
      setIsSavingDropdownValue(false);
    }
  };

  const handleDeleteOption = async (column: string, value: string) => {
    if (!window.confirm(`Are you sure you want to delete "${value}" from "${column}"?`)) {
      return;
    }

    try {
      const res = await fetch(
        `/api/dropdowns?action=deleteDropdownOption&column=${encodeURIComponent(
          column
        )}&value=${encodeURIComponent(value)}`,
        { method: "DELETE" }
      );
      const json = await res.json();
      if (json.success) {
        toast.success(`Option deleted from "${column}"`);
        refetchCurrentSection();
        if (column === "Purchaser") itemsBlockCache.clear();
        if (column === "Responsible Person") invalidateSection("responsible");
      } else {
        toast.error(json.error || "Failed to delete option");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to delete option");
    }
  };

  // Actions - Items
  const handleAddItem = async () => {
    setAddItemError("");

    // Determine the category name based on selection
    const finalCategory = selectedCategory === "OTHER" ? manualCategory.trim() : selectedCategory.trim();

    if (!finalCategory || !newItem.itemName.trim()) {
      setAddItemError("Category and Item Name are required.");
      return;
    }

    // Duplicate Check: Item Name — best-effort only now, against whichever ~100-row block
    // of the catalog is currently cached (data.items is paginated, see fetchItemsPage), not
    // the full list. The server's findItemDuplicate check (below) is still authoritative and
    // catches anything this quick client-side check misses.
    const existingItems: ItemRecord[] = data.items || [];
    const isDuplicate = existingItems.some(
      (item) => item.itemName.trim().toLowerCase() === newItem.itemName.trim().toLowerCase()
    );

    if (isDuplicate) {
      setAddItemError(`Item "${newItem.itemName}" already exists.`);
      return;
    }

    // Common Name is optional (left blank = auto-derived from Item Name by the DB), but if
    // given, check it client-side too (same best-effort caveat as above) — the DB has a
    // case-insensitive UNIQUE constraint and rejects a collision with a DIFFERENT common
    // rather than merging into it.
    const finalCommonName = newItem.commonItemName.trim();
    if (finalCommonName) {
      const commonNameTaken = existingItems.some(
        (item) => (item.commonItemName || "").trim().toLowerCase() === finalCommonName.toLowerCase()
      );
      if (commonNameTaken) {
        setAddItemError(`Common Name "${finalCommonName}" is already used by another common item.`);
        return;
      }
    }
    if (newItem.gstPercent !== "" && (Number(newItem.gstPercent) < 0 || Number(newItem.gstPercent) > 100)) {
      setAddItemError("GST % must be between 0 and 100.");
      return;
    }

    try {
      // No itemCode sent — it's never typed in anymore. The server generates it from the
      // category's prefix (see app/api/helper/itemCodeGenerator.ts) when it inserts the row.
      const res = await fetch("/api/dropdowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "addItem",
          category: finalCategory,
          itemName: newItem.itemName,
          purchaser: newItem.purchaser,
          commonItemName: finalCommonName || undefined,
          gstPercent: newItem.gstPercent,
          hsnCode: newItem.hsnCode,
          srnRequired: newItem.srnRequired,
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success("Item added successfully");
        setNewItem({ itemCode: "", category: "", itemName: "", purchaser: "", commonItemName: "", gstPercent: "18", hsnCode: "", srnRequired: "no" });
        setSelectedCategory("");
        setManualCategory("");
        setAddItemError("");
        setOpenItemModal(false);
        invalidateIndentDropdowns();
        refreshItemsList();
        if (!itemCategoryOptions.includes(finalCategory)) {
          setItemCategoryOptions((prev) => [...prev, finalCategory].sort());
        }
      } else {
        // Server also runs the duplicate check (findItemDuplicate) — surface its message
        // inline the same way, in case the client's already-loaded list was stale.
        setAddItemError(json.error || "Failed to add item");
      }
    } catch (err) {
      console.error(err);
      setAddItemError("Failed to add item");
    }
  };

  const handleOpenEditItem = (item: ItemRecord) => {
    fetchItemCategories();
    setEditingItem({
      id: item.id,
      itemCode: item.itemCode || "",
      category: item.category || "",
      itemName: item.itemName || "",
      purchaser: item.purchaser || "",
      commonItemName: item.commonItemName || "",
      gstPercent: item.gstPercent !== null && item.gstPercent !== undefined ? String(item.gstPercent) : "18",
      hsnCode: item.hsnCode || "",
      srnRequired: item.srnRequired ? "yes" : "no",
    });
    // Pre-select the existing category if it's a known one, else fall back to manual entry
    if (item.category && itemCategoryOptions.includes(item.category)) {
      setEditSelectedCategory(item.category);
      setEditManualCategory("");
    } else {
      setEditSelectedCategory("OTHER");
      setEditManualCategory(item.category || "");
    }
    setOpenEditItemModal(true);
  };

  const handleSaveEditItem = async () => {
    const finalCategory = editSelectedCategory === "OTHER" ? editManualCategory.trim() : editSelectedCategory.trim();

    if (!finalCategory || !editingItem.itemName.trim()) {
      toast.error("Category and Item Name are required");
      return;
    }

    // Common Name: only re-check uniqueness if it actually changed — the DB has the
    // authoritative case-insensitive UNIQUE constraint either way, this is just a friendlier
    // inline error for the common case of typing a name that's already someone else's (best
    // effort against the currently cached page only, same caveat as handleAddItem above).
    const finalCommonName = editingItem.commonItemName.trim();
    const originalCommonName = (data.items || []).find((item: ItemRecord) => item.id === editingItem.id)?.commonItemName?.trim() || "";
    if (finalCommonName && finalCommonName.toLowerCase() !== originalCommonName.toLowerCase()) {
      const commonNameTaken = (data.items || []).some(
        (item: ItemRecord) =>
          item.id !== editingItem.id &&
          (item.commonItemName || "").trim().toLowerCase() === finalCommonName.toLowerCase()
      );
      if (commonNameTaken) {
        toast.error(`Common Name "${finalCommonName}" is already used by another common item.`);
        return;
      }
    }
    if (editingItem.gstPercent !== "" && (Number(editingItem.gstPercent) < 0 || Number(editingItem.gstPercent) > 100)) {
      toast.error("GST % must be between 0 and 100.");
      return;
    }

    setIsSavingItem(true);
    try {
      const res = await fetch("/api/dropdowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "updateItem",
          id: editingItem.id,
          itemCode: editingItem.itemCode,
          category: finalCategory,
          itemName: editingItem.itemName,
          purchaser: editingItem.purchaser,
          commonItemName: finalCommonName || undefined,
          gstPercent: editingItem.gstPercent,
          hsnCode: editingItem.hsnCode,
          srnRequired: editingItem.srnRequired,
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success("Item updated successfully");
        setOpenEditItemModal(false);
        invalidateIndentDropdowns();
        refreshItemsList();
        if (!itemCategoryOptions.includes(finalCategory)) {
          setItemCategoryOptions((prev) => [...prev, finalCategory].sort());
        }
      } else {
        toast.error(json.error || "Failed to update item");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to update item");
    } finally {
      setIsSavingItem(false);
    }
  };

  const handleDeleteItem = async (id: string, name: string) => {
    if (!window.confirm(`Are you sure you want to delete item "${name}"?`)) {
      return;
    }

    try {
      const res = await fetch(`/api/dropdowns?action=deleteItem&id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (json.success) {
        toast.success("Item deleted successfully");
        refreshItemsList();
      } else {
        toast.error(json.error || "Failed to delete item");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to delete item");
    }
  };

  // Actions - Vendors
  const GST_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
  const CONTACT_PATTERN = /^\d{10}$/;
  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const handleAddVendor = async () => {
    setAddVendorError("");

    if (!newVendor.vendorName.trim()) {
      setAddVendorError("Vendor Name is required.");
      return;
    }
    if (!GST_PATTERN.test(newVendor.gstNumber.trim().toUpperCase())) {
      setAddVendorError("A valid 15-character GST number is required.");
      return;
    }
    if (!CONTACT_PATTERN.test(newVendor.contactNumber.trim())) {
      setAddVendorError("A valid 10-digit contact number is required.");
      return;
    }
    if (newVendor.emailId.trim() && !EMAIL_PATTERN.test(newVendor.emailId.trim())) {
      setAddVendorError("Invalid email address.");
      return;
    }

    // Duplicate Check: Vendor Name (the DB's own unique constraint is still the final guard)
    const existingVendors: VendorRecord[] = data.vendors || [];
    const isDuplicate = existingVendors.some(
      (vendor) => vendor.vendorName.trim().toLowerCase() === newVendor.vendorName.trim().toLowerCase()
    );
    if (isDuplicate) {
      setAddVendorError(`Vendor "${newVendor.vendorName}" already exists.`);
      return;
    }

    try {
      const res = await fetch("/api/dropdowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "addVendor",
          vendorName: newVendor.vendorName,
          gstNumber: newVendor.gstNumber,
          contactNumber: newVendor.contactNumber,
          emailId: newVendor.emailId,
          updatedBy: fullName,
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(`Vendor added successfully — code ${json.vendorCode}`);
        setNewVendor({ vendorName: "", gstNumber: "", contactNumber: "", emailId: "" });
        setAddVendorError("");
        setOpenVendorModal(false);
        // Reset page to 1 to see the new vendor at the top
        setVendorsPage(1);
        refetchCurrentSection();
      } else {
        // Server also runs the duplicate check (findVendorDuplicate) — surface its message
        // inline the same way, in case the client's already-loaded list was stale.
        setAddVendorError(json.error || "Failed to add vendor");
      }
    } catch (err) {
      console.error(err);
      setAddVendorError("Failed to add vendor");
    }
  };

  const handleOpenEditVendor = (vendor: VendorRecord) => {
    setEditingVendor({
      id: vendor.id,
      vendorCode: vendor.vendorCode || "",
      vendorName: vendor.vendorName || "",
      gstNumber: vendor.gstNumber || "",
      contactNumber: vendor.contactNumber || "",
      emailId: vendor.emailId || "",
    });
    setOpenEditVendorModal(true);
  };

  const handleSaveEditVendor = async () => {
    if (!editingVendor.vendorName.trim()) {
      toast.error("Vendor Name is required");
      return;
    }
    if (!GST_PATTERN.test(editingVendor.gstNumber.trim().toUpperCase())) {
      toast.error("A valid 15-character GST number is required");
      return;
    }
    if (!CONTACT_PATTERN.test(editingVendor.contactNumber.trim())) {
      toast.error("A valid 10-digit contact number is required");
      return;
    }
    if (editingVendor.emailId.trim() && !EMAIL_PATTERN.test(editingVendor.emailId.trim())) {
      toast.error("Invalid email address");
      return;
    }

    // Duplicate Check: Vendor Name (excluding this vendor's own current row)
    const existingVendors: VendorRecord[] = data.vendors || [];
    const isDuplicate = existingVendors.some(
      (vendor) =>
        vendor.id !== editingVendor.id &&
        vendor.vendorName.trim().toLowerCase() === editingVendor.vendorName.trim().toLowerCase()
    );
    if (isDuplicate) {
      toast.warning(`Vendor "${editingVendor.vendorName}" already exists.`);
      return;
    }

    setIsSavingVendor(true);
    try {
      const res = await fetch("/api/dropdowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "updateVendor",
          id: editingVendor.id,
          vendorName: editingVendor.vendorName,
          gstNumber: editingVendor.gstNumber,
          contactNumber: editingVendor.contactNumber,
          emailId: editingVendor.emailId,
          updatedBy: fullName,
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success("Vendor updated successfully");
        setOpenEditVendorModal(false);
        refetchCurrentSection();
      } else {
        toast.error(json.error || "Failed to update vendor");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to update vendor");
    } finally {
      setIsSavingVendor(false);
    }
  };

  const handleDeleteVendor = async (id: string, name: string) => {
    if (!window.confirm(`Are you sure you want to delete vendor "${name}"?`)) {
      return;
    }

    try {
      const res = await fetch(`/api/dropdowns?action=deleteVendor&id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (json.success) {
        toast.success("Vendor deleted successfully");
        refetchCurrentSection();
      } else {
        toast.error(json.error || "Failed to delete vendor");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to delete vendor");
    }
  };

  // Holidays Handlers
  const openAddHolidayModal = () => {
    setEditingHoliday({ id: "", date: "", name: "" });
    setOpenHolidayModal(true);
  };

  const openEditHolidayModal = (h: any) => {
    setEditingHoliday({ id: String(h.id), date: h.date || "", name: h.name || "" });
    setOpenHolidayModal(true);
  };

  const handleSaveHoliday = async () => {
    if (!editingHoliday.date || !editingHoliday.name.trim()) {
      toast.error("Date and Holiday Name are required");
      return;
    }

    setIsSavingHoliday(true);
    try {
      const res = await fetch("/api/dropdowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: editingHoliday.id ? "updateHoliday" : "addHoliday",
          id: editingHoliday.id || undefined,
          date: editingHoliday.date,
          name: editingHoliday.name.trim(),
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(editingHoliday.id ? "Holiday updated successfully" : "Holiday added successfully");
        setOpenHolidayModal(false);
        refetchCurrentSection();
      } else {
        toast.error(json.error || "Failed to save holiday");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to save holiday");
    } finally {
      setIsSavingHoliday(false);
    }
  };

  const handleDeleteHoliday = async (id: string, name: string) => {
    if (!window.confirm(`Are you sure you want to delete holiday "${name}"?`)) {
      return;
    }

    try {
      const res = await fetch(`/api/dropdowns?action=deleteHoliday&id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (json.success) {
        toast.success("Holiday deleted successfully");
        refetchCurrentSection();
      } else {
        toast.error(json.error || "Failed to delete holiday");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to delete holiday");
    }
  };

  // Responsible Persons Handlers (dynamic from database TAT rows)
  const filteredStages = useMemo(() => {
    const list = data.responsiblePersons || [];
    const search = responsibleSearch.toLowerCase().trim();
    if (!search) return list;
    return list.filter((r: any) => {
      const stage = r.stageName || "";
      const names = (r.responsibleNames || []).join(", ");
      return stage.toLowerCase().includes(search) || names.toLowerCase().includes(search);
    });
  }, [data.responsiblePersons, responsibleSearch]);

  const renderResponsibleBadges = (names: string[]) => {
    if (!names || names.length === 0) {
      return <span className="text-[#8a9bb0] italic text-xs font-semibold">No assignees configured</span>;
    }
    return (
      <div className="flex flex-wrap gap-1.5">
        {names.map((name, i) => (
          <Badge key={i} variant="outline" className="bg-[#f0f6fc]/50 font-bold text-[#1b5e98] text-[10px] uppercase border-[#e1edf9] px-2 py-0.5 rounded-full">
            {name.trim()}
          </Badge>
        ))}
      </div>
    );
  };

  const handleEditResponsible = (record: any) => {
    const { days, hours, minutes } = minutesToDHM(record.durationMinutes || 0);
    setEditingResp({
      id: record.id,
      stageName: record.stageName,
      days,
      hours,
      minutes,
      responsiblePersons: Array.isArray(record.responsibleNames) ? [...record.responsibleNames] : [],
    });
    setOpenRespModal(true);
  };

  const toggleEditingRespPerson = (name: string, checked: boolean) => {
    setEditingResp((prev) => ({
      ...prev,
      responsiblePersons: checked
        ? Array.from(new Set([...prev.responsiblePersons, name]))
        : prev.responsiblePersons.filter((n) => n !== name),
    }));
  };

  const handleSaveResponsible = async () => {
    setIsSavingResp(true);
    const totalMinutes = dhmToMinutes({
      days: editingResp.days,
      hours: editingResp.hours,
      minutes: editingResp.minutes,
    });
    try {
      const res = await fetch("/api/dropdowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "upsertResponsible",
          id: editingResp.id,
          stageName: editingResp.stageName,
          responsiblePersons: editingResp.responsiblePersons,
          durationMinutes: totalMinutes,
        })
      });
      const json = await res.json();
      if (json.success) {
        toast.success(`Responsible persons updated for "${editingResp.stageName}"`);
        setOpenRespModal(false);
        refetchCurrentSection();
      } else {
        toast.error(json.error || "Failed to update responsible persons");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to update responsible persons");
    } finally {
      setIsSavingResp(false);
    }
  };

  // Authentication Checks
  if (authLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[calc(100vh-4rem)]">
        <Loader2 className="w-8 h-8 animate-spin text-[#172030] mb-2" />
        <p className="text-sm font-semibold text-[#3a4859]">Authenticating access...</p>
      </div>
    );
  }

  if (role?.toUpperCase() !== "ADMIN") {
    return (
      <div className="flex flex-col items-center justify-center p-12 min-h-[calc(100vh-4rem)] text-center">
        <div className="p-4 bg-red-100 text-red-700 border border-red-300 rounded-full mb-4">
          <X className="w-12 h-12" />
        </div>
        <h2 className="text-2xl font-bold text-[#0c1320] tracking-tight">Access Denied</h2>
        <p className="text-[#3a4859] mt-2 max-w-md font-medium">
          This page is restricted to system administrators. Please contact your system administrator for access permissions.
        </p>
      </div>
    );
  }

  const activeMeta = TAB_META[activeTab] || TAB_META.dropdowns;
  // Whether the currently active sub-stage's own data has loaded yet — drives each tab's
  // inline loading state. The component itself (header, tabs, search/add controls) renders
  // immediately regardless; only the data-bearing area within the active tab waits on this.
  const sectionLoading = !loadedSections.has(activeTab);

  return (
    <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
      {/* Header — plain text, no card chrome (matches SSS/LTO/OTP's own sub-master pages).
          Dropdown Fields' own search + Add Value controls sit inline in this same row
          instead of a separate row inside the tab, since it has no other toolbar. Hidden on
          Vendors Master (viewport-fit, no-header layout, same as the stage pages). */}
      {activeTab !== "vendors" && (
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-[#0d2740] tracking-tight">{activeMeta.title}</h1>
          <p className="text-sm text-[#3a4859] font-medium mt-0.5">{activeMeta.description}</p>
        </div>
        {activeTab === "dropdowns" && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full sm:w-auto shrink-0">
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#4b5a6e]" />
              <Input
                placeholder="Search values..."
                value={dropdownTableSearch}
                onChange={(e) => setDropdownTableSearch(e.target.value)}
                className="pl-9 h-9 text-xs border-[#e1edf9] bg-white rounded-lg focus-visible:ring-[#0c1320] placeholder-[#4b5a6e] font-semibold text-[#172030]"
              />
            </div>
            <Button
              onClick={() => {
                setNewDropdownValue({ category: DROPDOWN_COLUMNS[0].key, value: "" });
                setOpenDropdownModal(true);
              }}
              className="bg-[#2274b8] hover:bg-[#1b5e98] text-white font-bold text-xs shadow-sm gap-2 h-9 rounded-lg cursor-pointer border-none w-fit shrink-0"
            >
              <Plus className="w-4 h-4" />
              Add Value
            </Button>
          </div>
        )}
        {activeTab === "items" && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full sm:w-auto shrink-0">
            <Badge variant="secondary" className="bg-[#f0f6fc]/50 border-[#e1edf9] text-[#1b5e98] font-bold px-3 py-1 text-xs w-fit shrink-0">
              {itemsTotalCount} items
            </Badge>
            <div className="relative w-full sm:w-80 lg:w-[26rem]">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#4b5a6e]" />
              <Input
                placeholder="Search code, category, or name..."
                value={itemsSearchInput}
                onChange={(e) => setItemsSearchInput(e.target.value)}
                className="pl-9 h-9 text-xs border-[#e1edf9] bg-white rounded-lg focus-visible:ring-[#0c1320] placeholder-[#4b5a6e] font-semibold text-[#172030]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                variant="outline"
                onClick={() => openMismatchTool("items")}
                className="border-amber-300 text-amber-800 hover:bg-amber-50 bg-amber-50/50 font-bold text-xs shadow-sm gap-2 h-9 rounded-lg cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                Fix Mismatched Items
              </Button>
              <Button
                onClick={() => {
                  fetchItemCategories();
                  setNewItem({ itemCode: "", category: "", itemName: "", purchaser: "", commonItemName: "", gstPercent: "18", hsnCode: "", srnRequired: "no" });
                  setSelectedCategory("");
                  setManualCategory("");
                  setAddItemError("");
                  setOpenItemModal(true);
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm gap-2 h-9 rounded-lg cursor-pointer border-none"
              >
                <Plus className="w-4 h-4" />
                Add Item
              </Button>
            </div>
          </div>
        )}
      </div>
      )}

      <Tabs value={activeTab} className="flex-1 flex flex-col overflow-hidden min-h-0">
          {/* TAB 1: DROPDOWN VALUES TABLE */}
          <TabsContent value="dropdowns" className="mt-4 outline-none flex-1 flex flex-col overflow-hidden min-h-0">
            {sectionLoading ? (
              <div className="flex-1 flex items-center justify-center text-[#4b5a6e] text-xs font-bold py-12">
                Loading dropdown values...
              </div>
            ) : (
              <div className="flex-1 overflow-auto rounded-xl border border-[#e1edf9] bg-white min-h-0">
                <table className="min-w-full border-separate border-spacing-0">
                  <thead className="sticky top-0 z-10 bg-[#eaf0f5]">
                    <tr>
                      {DROPDOWN_COLUMNS.map((col) => (
                        <th
                          key={col.key}
                          scope="col"
                          className="min-w-[180px] whitespace-nowrap border-b border-r border-[#dbe3ec] bg-[#eaf0f5] px-4 py-2.5 text-left text-xs font-bold text-[#0c1320] last:border-r-0"
                        >
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {dropdownTableRows.length === 0 ? (
                      <tr>
                        <td colSpan={DROPDOWN_COLUMNS.length} className="px-6 py-10 text-center text-sm font-semibold text-[#4b5a6e]">
                          No dropdown values found.
                        </td>
                      </tr>
                    ) : (
                      dropdownTableRows.map((row, rowIndex) => (
                        <tr key={rowIndex} className="hover:bg-[#f4f7fa] transition-colors">
                          {DROPDOWN_COLUMNS.map((col) => {
                            const value = row[col.key];
                            return (
                              <td
                                key={col.key}
                                className="border-b border-r border-[#eaf0f5] px-4 py-2 align-top text-xs font-semibold text-[#172030] last:border-r-0"
                              >
                                {value ? (
                                  <div className="group flex items-center justify-between gap-2">
                                    <span className="break-all">{value}</span>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteOption(col.key, value)}
                                      aria-label={`Delete ${value}`}
                                      className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-red-500 opacity-0 transition-opacity hover:bg-red-50 hover:text-red-700 group-hover:opacity-100"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-[#8a9bb0]">—</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </TabsContent>

          {/* TAB 2: ITEM MASTER TABLE */}
          <TabsContent value="items" className="mt-4 outline-none flex-grow flex flex-col overflow-hidden">
            <Card className="py-0 border border-[#e1edf9] shadow-xs flex-grow flex flex-col overflow-hidden min-h-0 bg-white">
              {/* Table Body Container. Deliberately a plain <table> here, not the shared
                  <Table> component — that component wraps its <table> in its own
                  "overflow-x-auto" div, which (per CSS, an auto/visible axis pairing computes
                  visible to auto) silently becomes the sticky header's scrolling ancestor
                  instead of this div, breaking position:sticky. A plain <table> keeps this
                  div as the only scroll container, so sticky works. */}
              <div className="flex-grow overflow-auto min-h-0">
                <table className="w-full border-collapse">
                  <TableHeader className="sticky top-0 z-10">
                    <TableRow className="bg-[#eaf0f5] hover:bg-[#eaf0f5] text-xs font-bold uppercase tracking-wider text-[#3a4859] border-b border-[#c3cedb]">
                      <TableHead className="w-[130px] text-center font-bold text-[#172030]">Actions</TableHead>
                      <TableHead className="font-bold text-[#172030]">Item Code</TableHead>
                      <TableHead className="font-bold text-[#172030]">Item Category</TableHead>
                      <TableHead className="font-bold text-[#172030]">Item Name</TableHead>
                      <TableHead className="font-bold text-[#172030]">Purchaser</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isItemsLoading ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-12 text-[#4b5a6e] text-xs font-bold">
                          Loading items...
                        </TableCell>
                      </TableRow>
                    ) : (data.items || []).length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-12 text-[#4b5a6e] text-sm font-bold">
                          No items catalogued.
                        </TableCell>
                      </TableRow>
                    ) : (
                      (data.items as ItemRecord[]).map((item) => (
                        <TableRow key={item.id} className="hover:bg-[#f4f7fa] border-b border-[#dbe3ec] transition-colors">
                          <TableCell className="text-center">
                            <div className="flex items-center justify-center gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px] text-amber-700 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 font-bold rounded-md cursor-pointer"
                                onClick={() => handleOpenEditItem(item)}
                              >
                                Edit
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-8 w-8 text-red-500 hover:bg-red-50 hover:text-red-700 rounded-md cursor-pointer border border-transparent hover:border-red-200"
                                onClick={() => handleDeleteItem(item.id, item.itemName)}
                              >
                                <Trash2 className="w-4 h-4 text-red-500" />
                              </Button>
                            </div>
                          </TableCell>
                          <TableCell className="font-mono text-xs font-bold text-[#263241]">
                            {item.itemCode || "N/A"}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="bg-[#f0f6fc]/50 font-bold text-[#1b5e98] text-[10px] uppercase border-[#e1edf9] px-2 py-0.5 rounded-full">
                              {item.category}
                            </Badge>
                          </TableCell>
                          <TableCell className="font-bold text-[#172030]">{item.itemName}</TableCell>
                          <TableCell className="font-semibold text-[#3a4859]">
                            {item.purchaser || <span className="text-[#8a9bb0] italic font-medium">Not set</span>}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </table>
              </div>

              {/* Server-side pagination — itemsTotalCount comes from the search/range query
                  in fetchItemsPage (/api/dropdowns?section=items), not a client-side count. */}
              {itemsTotalCount > 0 && (
                <div className="p-3 bg-[#eaf0f5]/70 border-t border-[#c3cedb] flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="text-sm text-[#3a4859] font-bold">
                      Showing {Math.min(itemsTotalCount, (itemsPage - 1) * itemsPerPage + 1)}-
                      {Math.min(itemsTotalCount, itemsPage * itemsPerPage)} of {itemsTotalCount} items
                    </span>
                    <label className="flex items-center gap-2 text-sm text-[#3a4859] font-bold">
                      Rows per page
                      <select
                        value={itemsPerPage}
                        onChange={(e) => setItemsPerPage(Number(e.target.value))}
                        className="h-9 rounded-lg border border-[#c3cedb] bg-white px-2 text-sm font-bold text-[#172030] cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#0c1320]"
                      >
                        {[10, 20, 50].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setItemsPage((prev) => Math.max(1, prev - 1))}
                      disabled={itemsPage === 1}
                      className="text-sm h-9 cursor-pointer rounded-lg bg-white border-[#c3cedb] font-bold text-[#172030]"
                    >
                      Previous
                    </Button>
                    <span className="text-sm font-extrabold text-[#0c1320] px-2">
                      Page {itemsPage} of {totalItemsPages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setItemsPage((prev) => Math.min(totalItemsPages, prev + 1))}
                      disabled={itemsPage === totalItemsPages}
                      className="text-sm h-9 cursor-pointer rounded-lg bg-white border-[#c3cedb] font-bold text-[#172030]"
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          </TabsContent>

          {/* TAB 3: VENDOR MASTER TABLE */}
          <TabsContent value="vendors" className="mt-0 outline-none flex-1 flex flex-col gap-2 overflow-hidden min-h-0">
            {/* Toolbar — plain row directly on the page background, no card chrome, matching
                every other refactored stage page's toolbar (e.g. Follow-Up Vendor). */}
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
                <Badge variant="secondary" className="bg-accent text-accent-foreground font-bold px-3 py-1 text-xs w-fit rounded-full">
                  Vendors ({filteredVendors.length})
                </Badge>
                <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search vendor code or name..."
                    value={vendorsSearch}
                    onChange={(e) => setVendorsSearch(e.target.value)}
                    className="h-9 pl-9 bg-card border-input focus:ring-ring focus:border-ring text-xs font-semibold"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  onClick={() => openMismatchTool("vendors")}
                  className="border-amber-300 text-amber-800 hover:bg-amber-50 bg-amber-50/50 font-bold text-xs shadow-sm gap-2 h-9 rounded-lg cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5" />
                  Fix Mismatched Vendors
                </Button>
                <Button
                  onClick={() => {
                    setNewVendor({ vendorName: "", gstNumber: "", contactNumber: "", emailId: "" });
                    setAddVendorError("");
                    setOpenVendorModal(true);
                  }}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm gap-2 h-9 rounded-lg cursor-pointer border-none"
                >
                  <Plus className="w-4 h-4" />
                  Add Vendor
                </Button>
              </div>
            </div>

            {/* Table card — same chrome as PaginatedTable (components/paginated-table.tsx)
                so every stage/master list shares one visual language. */}
            <div className="border border-border rounded-lg bg-card overflow-hidden flex-1 flex flex-col min-h-0">
              <div className="flex-1 min-h-0 overflow-auto relative">
                <Table className="border-collapse min-w-max">
                  <TableHeader className="sticky top-0 z-30 bg-accent shadow-xs">
                    <TableRow className="hover:bg-transparent border-none">
                      <TableHead className="w-[130px] text-center font-bold text-accent-foreground">Actions</TableHead>
                      <TableHead className="font-bold text-accent-foreground">Vendor Code</TableHead>
                      <TableHead className="font-bold text-accent-foreground">Vendor Name</TableHead>
                      <TableHead className="font-bold text-accent-foreground">GST Number</TableHead>
                      <TableHead className="font-bold text-accent-foreground">Contact Number</TableHead>
                      <TableHead className="font-bold text-accent-foreground">Email</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sectionLoading ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-12 text-muted-foreground text-xs font-bold">
                          Loading vendors...
                        </TableCell>
                      </TableRow>
                    ) : paginatedVendors.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-12 text-muted-foreground text-sm font-bold">
                          No vendors catalogued.
                        </TableCell>
                      </TableRow>
                    ) : (
                      paginatedVendors.map((vendor) => (
                        <TableRow key={vendor.id} className="odd:bg-card even:bg-muted/30 hover:bg-accent/30 border-b border-border transition-colors">
                          <TableCell className="text-center">
                            <div className="flex items-center justify-center gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px] text-amber-700 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 font-bold rounded-md cursor-pointer"
                                onClick={() => handleOpenEditVendor(vendor)}
                              >
                                Edit
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-8 w-8 text-red-500 hover:bg-red-50 hover:text-red-700 rounded-md cursor-pointer border border-transparent hover:border-red-200"
                                onClick={() => handleDeleteVendor(vendor.id, vendor.vendorName)}
                              >
                                <Trash2 className="w-4 h-4 text-red-500" />
                              </Button>
                            </div>
                          </TableCell>
                          <TableCell className="font-mono text-xs font-bold text-foreground">
                            {vendor.vendorCode || "N/A"}
                          </TableCell>
                          <TableCell className="font-bold text-foreground">{vendor.vendorName}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{vendor.gstNumber || "—"}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{vendor.contactNumber || "—"}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{vendor.emailId || "—"}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>

              {/* Pagination footer — same layout/classes as PaginatedTable's footer. */}
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-border bg-muted/40 text-sm text-muted-foreground">
                <div className="flex items-center gap-2">
                  <span>Rows per page:</span>
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setVendorsPage(1);
                    }}
                    className="h-8 rounded-md border border-input bg-card px-2 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    {[25, 50, 100].map((size) => (
                      <option key={size} value={size}>{size}</option>
                    ))}
                  </select>
                </div>

                <span>
                  {filteredVendors.length === 0
                    ? "No vendors"
                    : `Showing ${Math.min(filteredVendors.length, (vendorsPage - 1) * pageSize + 1)}-${Math.min(filteredVendors.length, vendorsPage * pageSize)} of ${filteredVendors.length} vendors`}
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setVendorsPage((prev) => Math.max(1, prev - 1))}
                    disabled={vendorsPage <= 1}
                    className="h-8 w-8 flex items-center justify-center rounded-md border border-input bg-card disabled:opacity-40 disabled:cursor-not-allowed hover:bg-accent cursor-pointer"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="font-medium text-foreground">Page {vendorsPage} of {totalVendorsPages}</span>
                  <button
                    type="button"
                    onClick={() => setVendorsPage((prev) => Math.min(totalVendorsPages, prev + 1))}
                    disabled={vendorsPage >= totalVendorsPages}
                    className="h-8 w-8 flex items-center justify-center rounded-md border border-input bg-card disabled:opacity-40 disabled:cursor-not-allowed hover:bg-accent cursor-pointer"
                    aria-label="Next page"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* TAB 4: STAGE-WISE RESPONSIBLE PERSONS TABLE */}
          <TabsContent value="responsible" className="mt-4 outline-none flex-grow flex flex-col overflow-hidden space-y-4">
            {/* Office Hours info strip */}
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-violet-50/70 border border-violet-100">
                <div className="p-1.5 bg-violet-600 rounded-lg text-white shrink-0">
                  <Clock className="w-3.5 h-3.5" />
                </div>
                <div>
                  <p className="text-[9px] font-bold text-violet-500 uppercase tracking-wider leading-none">Office Hours</p>
                  <p className="text-xs font-extrabold text-violet-900 mt-0.5">{data.officeHours?.label || "9:30 AM – 6:30 PM"}</p>
                </div>
              </div>
            </div>

            <Card className="border border-[#e1edf9] shadow-xs flex-grow flex flex-col overflow-hidden min-h-0 bg-white">
              <div className="p-4 bg-[#eaf0f5]/70 border-b border-[#e1edf9] flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full sm:w-auto">
                  <Badge variant="secondary" className="bg-[#f0f6fc]/50 border-[#e1edf9] text-[#1b5e98] font-bold px-3 py-1 text-xs w-fit">
                    Stages ({(data.responsiblePersons || []).length})
                  </Badge>
                  <div className="relative w-full sm:w-64 lg:w-80">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#4b5a6e]" />
                    <Input
                      placeholder="Search stage or assigned person..."
                      value={responsibleSearch}
                      onChange={(e) => setResponsibleSearch(e.target.value)}
                      className="pl-9 h-9 text-xs border-[#e1edf9] bg-white rounded-lg focus-visible:ring-[#0c1320] placeholder-[#4b5a6e] font-semibold text-[#172030]"
                    />
                  </div>
                </div>
              </div>

              {/* Table Container */}
              <div className="flex-grow overflow-y-auto min-h-0">
                <Table className="border-collapse">
                  <TableHeader>
                    <TableRow className="bg-[#eaf0f5] hover:bg-[#eaf0f5] text-xs font-bold uppercase tracking-wider text-[#3a4859] border-b border-[#e1edf9]">
                      <TableHead className="w-[100px] text-center font-bold text-[#172030]">Actions</TableHead>
                      <TableHead className="font-bold text-[#172030]">Stage Name</TableHead>
                      <TableHead className="w-[120px] text-center font-bold text-[#172030]">TAT (Limit)</TableHead>
                      <TableHead className="font-bold text-[#172030]">Responsible Person(s)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sectionLoading ? (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center py-12 text-[#4b5a6e] text-xs font-bold">
                          Loading stages...
                        </TableCell>
                      </TableRow>
                    ) : filteredStages.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center py-12 text-[#4b5a6e] text-sm font-bold">
                          No matching stages found.
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredStages.map((record: any) => {
                        const names: string[] = record.responsibleNames || [];
                        const tatDisplay = formatDurationShort(record.durationMinutes || 0);
                        return (
                          <TableRow key={record.id} className="hover:bg-[#f4f7fa] border-b border-[#f0f6fc]/60 transition-colors">
                            <TableCell className="text-center">
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-xs h-7 px-3 text-amber-700 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 font-bold rounded-lg cursor-pointer"
                                onClick={() => handleEditResponsible(record)}
                              >
                                Edit
                              </Button>
                            </TableCell>
                            <TableCell className="font-bold text-[#172030]">{record.stageName}</TableCell>
                            <TableCell className="text-center">
                              <Badge variant="outline" className="bg-violet-50/70 border-violet-200 text-violet-700 font-bold text-[11px] px-2 py-0.5 rounded-full">
                                {tatDisplay}
                              </Badge>
                            </TableCell>
                            <TableCell>{renderResponsibleBadges(names)}</TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </Card>
          </TabsContent>

          {/* TAB 5: HOLIDAYS MASTER */}
          <TabsContent value="holidays" className="mt-4 outline-none flex-grow flex flex-col overflow-hidden">
            <Card className="border border-amber-100 shadow-xs flex-grow flex flex-col overflow-hidden min-h-0 bg-white">
              <div className="p-4 bg-[#eaf0f5]/70 border-b border-amber-100 flex items-center justify-between gap-3 shrink-0 flex-wrap">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full sm:w-auto">
                  <Badge variant="secondary" className="bg-amber-50/60 border-amber-100 text-amber-700 font-bold px-3 py-1 text-xs w-fit">
                    Holidays ({(data.holidays || []).length})
                  </Badge>
                  <div className="relative w-full sm:w-64 lg:w-80">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#4b5a6e]" />
                    <Input
                      placeholder="Search holiday name, day or date..."
                      value={holidaySearch}
                      onChange={(e) => setHolidaySearch(e.target.value)}
                      className="pl-9 h-9 text-xs border-amber-100 bg-white rounded-lg focus-visible:ring-amber-500 placeholder-[#4b5a6e] font-semibold text-[#172030]"
                    />
                  </div>
                </div>
                <Button
                  size="sm"
                  onClick={openAddHolidayModal}
                  className="h-9 px-3.5 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4 mr-1.5" /> Add Holiday
                </Button>
              </div>

              {/* Table Container */}
              <div className="flex-grow overflow-y-auto min-h-0">
                <Table className="border-collapse">
                  <TableHeader>
                    <TableRow className="bg-[#eaf0f5] hover:bg-[#eaf0f5] text-xs font-bold uppercase tracking-wider text-[#3a4859] border-b border-amber-100">
                      <TableHead className="w-[100px] text-center font-bold text-[#172030]">Actions</TableHead>
                      <TableHead className="w-[130px] font-bold text-[#172030]">Date</TableHead>
                      <TableHead className="w-[120px] font-bold text-[#172030]">Day</TableHead>
                      <TableHead className="font-bold text-[#172030]">Holiday Name</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sectionLoading ? (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center py-12 text-[#4b5a6e] text-xs font-bold">
                          Loading holidays...
                        </TableCell>
                      </TableRow>
                    ) : filteredHolidays.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center py-12 text-[#4b5a6e] text-sm font-bold">
                          No holidays configured.
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredHolidays.map((h: any, i: number) => (
                        <TableRow key={h.id ?? i} className="hover:bg-[#f4f7fa] border-b border-amber-50/60 transition-colors">
                          <TableCell className="text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-xs h-7 px-2.5 text-amber-700 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 font-bold rounded-lg cursor-pointer"
                                onClick={() => openEditHolidayModal(h)}
                              >
                                <Pencil className="w-3 h-3" />
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-xs h-7 px-2.5 text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 font-bold rounded-lg cursor-pointer"
                                onClick={() => handleDeleteHoliday(String(h.id), h.name || "this holiday")}
                              >
                                <Trash2 className="w-3 h-3" />
                              </Button>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="bg-amber-50/70 border-amber-200 text-amber-700 font-bold text-[11px] px-2 py-0.5 rounded-full">
                              {h.date}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-[#3a4859] font-semibold">{h.day}</TableCell>
                          <TableCell className="font-bold text-[#172030]">{h.name || "Holiday"}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </Card>
          </TabsContent>
      </Tabs>

      {/* Add Dropdown Value Modal */}
      <Dialog open={openDropdownModal} onOpenChange={setOpenDropdownModal}>
        <DialogContent className="sm:max-w-md bg-white">
          <DialogHeader>
            <DialogTitle className="text-[#0c1320]">Add Dropdown Value</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-[#3a4859]">Category</Label>
              <select
                value={newDropdownValue.category}
                onChange={(e) => setNewDropdownValue((prev) => ({ ...prev, category: e.target.value }))}
                className="h-9 w-full rounded-md border border-[#c3cedb] bg-white px-3 text-sm font-medium text-[#172030] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0c1320]"
              >
                {DROPDOWN_COLUMNS.map((col) => (
                  <option key={col.key} value={col.key}>
                    {col.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-[#3a4859]">Value</Label>
              <Input
                placeholder="Enter dropdown value"
                value={newDropdownValue.value}
                onChange={(e) => setNewDropdownValue((prev) => ({ ...prev, value: e.target.value }))}
                className="h-9 text-sm border-[#c3cedb] focus-visible:ring-[#0c1320]"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpenDropdownModal(false)} className="cursor-pointer">
              Cancel
            </Button>
            <Button
              onClick={handleAddOption}
              disabled={isSavingDropdownValue}
              className="bg-[#2274b8] hover:bg-[#1b5e98] text-white cursor-pointer"
            >
              {isSavingDropdownValue ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
              Add Value
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / Edit Holiday Modal */}
      <Dialog open={openHolidayModal} onOpenChange={setOpenHolidayModal}>
        <DialogContent className="sm:max-w-md bg-white">
          <DialogHeader>
            <DialogTitle className="text-amber-900">
              {editingHoliday.id ? "Edit Holiday" : "Add Holiday"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-[#3a4859]">Date</Label>
              <Input
                type="date"
                value={editingHoliday.date}
                onChange={(e) => setEditingHoliday((prev) => ({ ...prev, date: e.target.value }))}
                className="h-9 text-sm border-amber-200 focus-visible:ring-amber-500"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-[#3a4859]">Holiday Name</Label>
              <Input
                placeholder="e.g. Diwali"
                value={editingHoliday.name}
                onChange={(e) => setEditingHoliday((prev) => ({ ...prev, name: e.target.value }))}
                className="h-9 text-sm border-amber-200 focus-visible:ring-amber-500"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setOpenHolidayModal(false)}
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSaveHoliday}
              disabled={isSavingHoliday}
              className="bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
            >
              {isSavingHoliday ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
              {editingHoliday.id ? "Save Changes" : "Add Holiday"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Responsible Persons Modal */}
      <Dialog open={openRespModal} onOpenChange={setOpenRespModal}>
        <DialogContent className="sm:max-w-lg bg-white border-0 rounded-2xl p-0 shadow-2xl overflow-hidden">
          <DialogHeader className="p-6 pb-5 bg-gradient-to-br from-[#2274b8] via-[#2274b8] to-violet-700 space-y-0">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-white/15 rounded-xl backdrop-blur-sm ring-1 ring-white/20">
                <Clock className="w-5 h-5 text-white" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold text-white tracking-tight">Edit Stage TAT & Responsible Persons</DialogTitle>
                <p className="text-[11px] font-medium text-[#e1edf9] mt-0.5">Configure turnaround time and assignees for this stage</p>
              </div>
            </div>
          </DialogHeader>

          <div className="p-6 space-y-5 max-h-[65vh] overflow-y-auto animate-in fade-in slide-in-from-top-1 duration-200">
            {/* Stage Name */}
            <div className="space-y-1.5">
              <Label className="text-[11px] font-bold text-[#64748b] uppercase tracking-wider">Stage Name</Label>
              <Input
                value={editingResp.stageName}
                disabled
                className="h-10 text-sm border-[#dbe3ec] bg-[#eaf0f5] font-bold text-[#3a4859] focus-visible:ring-0 cursor-not-allowed"
              />
            </div>

            {/* TAT */}
            <div className="space-y-2 p-4 rounded-xl bg-violet-50/60 border border-violet-100">
              <Label className="text-[11px] font-bold text-violet-800 uppercase tracking-wider flex items-center gap-1.5">
                <Timer className="w-3.5 h-3.5" />
                Turnaround Time (TAT)
              </Label>
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Input
                    type="number"
                    min="0"
                    value={editingResp.days === 0 ? "" : editingResp.days}
                    placeholder="0"
                    onChange={(e) => setEditingResp((prev) => ({ ...prev, days: parseInt(e.target.value) || 0 }))}
                    className="h-10 text-sm text-center border-violet-200 bg-white rounded-lg focus-visible:ring-violet-500 font-bold text-[#172030]"
                  />
                  <p className="text-[10px] text-center font-bold text-violet-600 uppercase tracking-wide">Days</p>
                </div>
                <div className="space-y-1">
                  <Input
                    type="number"
                    min="0"
                    max="23"
                    value={editingResp.hours === 0 ? "" : editingResp.hours}
                    placeholder="0"
                    onChange={(e) => setEditingResp((prev) => ({ ...prev, hours: parseInt(e.target.value) || 0 }))}
                    className="h-10 text-sm text-center border-violet-200 bg-white rounded-lg focus-visible:ring-violet-500 font-bold text-[#172030]"
                  />
                  <p className="text-[10px] text-center font-bold text-violet-600 uppercase tracking-wide">Hours</p>
                </div>
                <div className="space-y-1">
                  <Input
                    type="number"
                    min="0"
                    max="59"
                    value={editingResp.minutes === 0 ? "" : editingResp.minutes}
                    placeholder="0"
                    onChange={(e) => setEditingResp((prev) => ({ ...prev, minutes: parseInt(e.target.value) || 0 }))}
                    className="h-10 text-sm text-center border-violet-200 bg-white rounded-lg focus-visible:ring-violet-500 font-bold text-[#172030]"
                  />
                  <p className="text-[10px] text-center font-bold text-violet-600 uppercase tracking-wide">Minutes</p>
                </div>
              </div>
              <p className="text-[10px] font-semibold text-violet-700 pt-1">
                Total: {formatDurationShort(dhmToMinutes(editingResp))}
              </p>
            </div>

            {/* Responsible Persons */}
            <div className="space-y-2 p-4 rounded-xl bg-[#f0f6fc]/60 border border-[#e1edf9]">
              <Label className="text-[11px] font-bold text-[#174d7c] uppercase tracking-wider flex items-center gap-1.5">
                <UserCircle2 className="w-3.5 h-3.5" />
                Responsible Person(s)
              </Label>
              {(data.responsiblePersonOptions || []).length === 0 ? (
                <p className="text-xs font-semibold text-[#64748b] bg-white border border-dashed border-[#c5ddf3] rounded-lg p-3">
                  No names configured yet. Add names under "Responsible Person" in the Dropdown Fields tab first.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                  {(data.responsiblePersonOptions || []).map((name: string) => {
                    const checked = editingResp.responsiblePersons.includes(name);
                    return (
                      <label
                        key={name}
                        className={cn(
                          "flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer transition-all text-xs font-bold",
                          checked
                            ? "bg-[#2274b8] border-[#2274b8] text-white shadow-sm"
                            : "bg-white border-[#e1edf9] text-[#3a4859] hover:border-[#9cc4ea] hover:bg-[#f0f6fc]/50"
                        )}
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(v) => toggleEditingRespPerson(name, !!v)}
                          className={cn(
                            "shrink-0",
                            checked ? "border-white data-[state=checked]:bg-white data-[state=checked]:text-[#2274b8]" : "border-[#9cc4ea]"
                          )}
                        />
                        <span className="truncate">{name}</span>
                      </label>
                    );
                  })}
                </div>
              )}
              <p className="text-[10px] text-[#2274b8]/80 font-semibold pt-0.5">
                {editingResp.responsiblePersons.length} selected
              </p>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0 border-t border-[#eaf0f5] p-4 bg-[#f4f7fa]/70">
            <Button
              variant="outline"
              onClick={() => setOpenRespModal(false)}
              className="text-xs h-9 rounded-lg cursor-pointer border-[#c3cedb] bg-white font-bold"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSaveResponsible}
              disabled={isSavingResp}
              className="bg-[#2274b8] hover:bg-[#1b5e98] text-white text-xs h-9 rounded-lg cursor-pointer font-bold gap-2 shadow-sm shadow-[#c5ddf3]"
            >
              {isSavingResp && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Item Modal */}
      <Dialog open={openItemModal} onOpenChange={setOpenItemModal}>
        <DialogContent className="sm:max-w-md bg-white border border-[#c3cedb] rounded-xl p-6 shadow-xl">
          <DialogHeader className="border-b border-[#dbe3ec] pb-2">
            <DialogTitle className="text-lg font-bold text-[#0c1320] tracking-tight">Add New Item</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 my-4">
            {addItemError && (
              <div className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {addItemError}
              </div>
            )}
            {/* Category Dropdown Selection & Other Manually option */}
            <div className="space-y-1.5">
              <Label htmlFor="categorySelect" className="text-xs font-bold text-[#172030]">Item Category</Label>
              <select
                id="categorySelect"
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="flex h-9 w-full rounded-md border border-[#c3cedb] bg-white px-3 py-1 text-xs font-semibold shadow-xs transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-[#0c1320] cursor-pointer"
              >
                <option value="">Select Category...</option>
                <option value="OTHER">OTHER (ENTER MANUALLY)</option>
                {itemCategoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {selectedCategory === "OTHER" && (
              <div className="space-y-1.5 animate-in fade-in slide-in-from-top-1 duration-200">
                <Label htmlFor="categoryManual" className="text-xs font-bold text-[#172030]">Enter Category Manually</Label>
                <Input
                  id="categoryManual"
                  placeholder="e.g. Cables"
                  value={manualCategory}
                  onChange={(e) => setManualCategory(e.target.value)}
                  className="h-9 text-xs border-[#c3cedb] focus-visible:ring-[#172030] font-semibold text-[#172030]"
                />
              </div>
            )}

            {addItemFinalCategory && (
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-[#172030]">Item Code (Preview)</Label>
                <Input
                  readOnly
                  value={isPreviewingItemCode ? "Calculating..." : previewedItemCode || "—"}
                  className="h-9 text-xs bg-[#f4f7fa] font-mono font-semibold text-[#3a4859] cursor-not-allowed"
                />
                <p className="text-[11px] text-[#64748b]">
                  Assigned for real when you save — this is just a preview.
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="itemName" className="text-xs font-bold text-[#172030]">Item Name</Label>
              <Input
                id="itemName"
                placeholder="e.g. 3 Core Copper Cable"
                value={newItem.itemName}
                onChange={(e) => setNewItem((prev) => ({ ...prev, itemName: e.target.value }))}
                className="h-9 text-xs border-[#c3cedb] focus-visible:ring-[#0c1320] font-semibold"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="purchaserSelect" className="text-xs font-bold text-[#172030]">Purchaser</Label>
              <select
                id="purchaserSelect"
                value={newItem.purchaser}
                onChange={(e) => setNewItem((prev) => ({ ...prev, purchaser: e.target.value }))}
                className="flex h-9 w-full rounded-md border border-[#c3cedb] bg-white px-3 py-1 text-xs font-semibold shadow-xs transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-[#0c1320] cursor-pointer"
              >
                <option value="">Select Purchaser...</option>
                {(data.purchaserOptions || []).map((p: string) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="commonItemName" className="text-xs font-bold text-[#172030]">Common Name (Optional)</Label>
              <Input
                id="commonItemName"
                placeholder="Leave blank to auto-use the Item Name"
                value={newItem.commonItemName}
                onChange={(e) => setNewItem((prev) => ({ ...prev, commonItemName: e.target.value }))}
                className="h-9 text-xs border-[#c3cedb] focus-visible:ring-[#0c1320] font-semibold"
              />
              <p className="text-[10px] text-[#64748b]">
                Groups this item with its Lite/UT siblings under one shared product family (category, GST % and HSN are shared across the group).
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="gstPercent" className="text-xs font-bold text-[#172030]">GST %</Label>
                <Input
                  id="gstPercent"
                  type="number"
                  min="0"
                  max="100"
                  placeholder="18"
                  value={newItem.gstPercent}
                  onChange={(e) => setNewItem((prev) => ({ ...prev, gstPercent: e.target.value }))}
                  className="h-9 text-xs border-[#c3cedb] focus-visible:ring-[#0c1320] font-semibold"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hsnCode" className="text-xs font-bold text-[#172030]">HSN Code</Label>
                <Input
                  id="hsnCode"
                  placeholder="e.g. 8544"
                  value={newItem.hsnCode}
                  onChange={(e) => setNewItem((prev) => ({ ...prev, hsnCode: e.target.value }))}
                  className="h-9 text-xs border-[#c3cedb] focus-visible:ring-[#0c1320] font-semibold"
                />
              </div>
            </div>
              <div className="space-y-1.5">
                <Label htmlFor="srnRequiredSelect" className="text-xs font-bold text-[#172030]">SRN Required</Label>
                <select
                  id="srnRequiredSelect"
                  value={newItem.srnRequired}
                  onChange={(e) => setNewItem((prev) => ({ ...prev, srnRequired: e.target.value }))}
                  className="flex h-9 w-full rounded-md border border-[#c3cedb] bg-white px-3 py-1 text-xs font-semibold shadow-xs transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-[#0c1320] cursor-pointer"
                >
                  <option value="no">No — serial optional</option>
                  <option value="yes">Yes — serial mandatory while packing</option>
                </select>
                <p className="text-[10px] text-[#667085]">Applies to all items sharing this common name (Lite / UT).</p>
              </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0 border-t border-[#dbe3ec] pt-3">
            <Button
              variant="outline"
              onClick={() => setOpenItemModal(false)}
              className="text-xs h-9 rounded-lg cursor-pointer border-[#c3cedb] font-bold"
            >
              Cancel
            </Button>
            <Button
              onClick={handleAddItem}
              className="bg-[#172030] hover:bg-[#263241] text-white text-xs h-9 rounded-lg cursor-pointer font-bold"
            >
              Add Item
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Item Modal */}
      <Dialog open={openEditItemModal} onOpenChange={setOpenEditItemModal}>
        <DialogContent className="sm:max-w-md bg-white border border-[#c3cedb] rounded-xl p-6 shadow-xl">
          <DialogHeader className="border-b border-[#dbe3ec] pb-2">
            <DialogTitle className="text-lg font-bold text-[#0c1320] tracking-tight">Edit Item</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 my-4">
            <div className="space-y-1.5">
              <Label htmlFor="editItemCode" className="text-xs font-bold text-[#172030]">Item Code (Optional)</Label>
              <Input
                id="editItemCode"
                placeholder="e.g. ITM-001"
                value={editingItem.itemCode}
                onChange={(e) => setEditingItem((prev) => ({ ...prev, itemCode: e.target.value }))}
                className="h-9 text-xs border-[#c3cedb] focus-visible:ring-[#0c1320] font-semibold"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="editCategorySelect" className="text-xs font-bold text-[#172030]">Item Category</Label>
              <select
                id="editCategorySelect"
                value={editSelectedCategory}
                onChange={(e) => setEditSelectedCategory(e.target.value)}
                className="flex h-9 w-full rounded-md border border-[#c3cedb] bg-white px-3 py-1 text-xs font-semibold shadow-xs transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-[#0c1320] cursor-pointer"
              >
                <option value="">Select Category...</option>
                <option value="OTHER">OTHER (ENTER MANUALLY)</option>
                {itemCategoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {editSelectedCategory === "OTHER" && (
              <div className="space-y-1.5 animate-in fade-in slide-in-from-top-1 duration-200">
                <Label htmlFor="editCategoryManual" className="text-xs font-bold text-[#172030]">Enter Category Manually</Label>
                <Input
                  id="editCategoryManual"
                  placeholder="e.g. Cables"
                  value={editManualCategory}
                  onChange={(e) => setEditManualCategory(e.target.value)}
                  className="h-9 text-xs border-[#c3cedb] focus-visible:ring-[#172030] font-semibold text-[#172030]"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="editItemName" className="text-xs font-bold text-[#172030]">Item Name</Label>
              <Input
                id="editItemName"
                placeholder="e.g. 3 Core Copper Cable"
                value={editingItem.itemName}
                onChange={(e) => setEditingItem((prev) => ({ ...prev, itemName: e.target.value }))}
                className="h-9 text-xs border-[#c3cedb] focus-visible:ring-[#0c1320] font-semibold"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="editPurchaserSelect" className="text-xs font-bold text-[#172030]">Purchaser</Label>
              <select
                id="editPurchaserSelect"
                value={editingItem.purchaser}
                onChange={(e) => setEditingItem((prev) => ({ ...prev, purchaser: e.target.value }))}
                className="flex h-9 w-full rounded-md border border-[#c3cedb] bg-white px-3 py-1 text-xs font-semibold shadow-xs transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-[#0c1320] cursor-pointer"
              >
                <option value="">Select Purchaser...</option>
                {(data.purchaserOptions || []).map((p: string) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="editCommonItemName" className="text-xs font-bold text-[#172030]">Common Name (Optional)</Label>
              <Input
                id="editCommonItemName"
                placeholder="Leave blank to auto-use the Item Name"
                value={editingItem.commonItemName}
                onChange={(e) => setEditingItem((prev) => ({ ...prev, commonItemName: e.target.value }))}
                className="h-9 text-xs border-[#c3cedb] focus-visible:ring-[#0c1320] font-semibold"
              />
              <p className="text-[10px] text-[#64748b]">
                Shared by every item of this common item (category, GST % and HSN are shared across the group).
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="editGstPercent" className="text-xs font-bold text-[#172030]">GST %</Label>
                <Input
                  id="editGstPercent"
                  type="number"
                  min="0"
                  max="100"
                  placeholder="18"
                  value={editingItem.gstPercent}
                  onChange={(e) => setEditingItem((prev) => ({ ...prev, gstPercent: e.target.value }))}
                  className="h-9 text-xs border-[#c3cedb] focus-visible:ring-[#0c1320] font-semibold"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="editHsnCode" className="text-xs font-bold text-[#172030]">HSN Code</Label>
                <Input
                  id="editHsnCode"
                  placeholder="e.g. 8544"
                  value={editingItem.hsnCode}
                  onChange={(e) => setEditingItem((prev) => ({ ...prev, hsnCode: e.target.value }))}
                  className="h-9 text-xs border-[#c3cedb] focus-visible:ring-[#0c1320] font-semibold"
                />
              </div>
            </div>
              <div className="space-y-1.5">
                <Label htmlFor="editSrnRequiredSelect" className="text-xs font-bold text-[#172030]">SRN Required</Label>
                <select
                  id="editSrnRequiredSelect"
                  value={editingItem.srnRequired}
                  onChange={(e) => setEditingItem((prev) => ({ ...prev, srnRequired: e.target.value }))}
                  className="flex h-9 w-full rounded-md border border-[#c3cedb] bg-white px-3 py-1 text-xs font-semibold shadow-xs transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-[#0c1320] cursor-pointer"
                >
                  <option value="no">No — serial optional</option>
                  <option value="yes">Yes — serial mandatory while packing</option>
                </select>
                <p className="text-[10px] text-[#667085]">Applies to all items sharing this common name (Lite / UT).</p>
              </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0 border-t border-[#dbe3ec] pt-3">
            <Button
              variant="outline"
              onClick={() => setOpenEditItemModal(false)}
              className="text-xs h-9 rounded-lg cursor-pointer border-[#c3cedb] font-bold"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSaveEditItem}
              disabled={isSavingItem}
              className="bg-[#172030] hover:bg-[#263241] text-white text-xs h-9 rounded-lg cursor-pointer font-bold gap-2"
            >
              {isSavingItem && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Vendor Modal */}
      <Dialog open={openEditVendorModal} onOpenChange={setOpenEditVendorModal}>
        <DialogContent className="sm:max-w-sm bg-card border border-border rounded-xl p-5 shadow-xl">
          <DialogHeader className="border-b border-border pb-2">
            <DialogTitle className="text-base font-bold text-foreground tracking-tight">Edit Vendor</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 my-2">
            <div className="space-y-1">
              <Label htmlFor="editVendorCode" className="text-xs font-bold text-foreground">Vendor Code</Label>
              <Input
                id="editVendorCode"
                value={editingVendor.vendorCode}
                disabled
                className="h-8 text-xs font-semibold bg-muted text-muted-foreground cursor-not-allowed"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="editVendorName" className="text-xs font-bold text-foreground">Vendor Name</Label>
              <Input
                id="editVendorName"
                placeholder="e.g. Acme Corp Industries"
                value={editingVendor.vendorName}
                onChange={(e) => setEditingVendor((prev) => ({ ...prev, vendorName: e.target.value }))}
                className="h-8 text-xs bg-card border-input focus-visible:ring-ring font-semibold"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="editVendorGst" className="text-xs font-bold text-foreground">
                GST Number <span className="text-red-500">*</span>
              </Label>
              <Input
                id="editVendorGst"
                placeholder="e.g. 27AAAAA0000A1Z5"
                value={editingVendor.gstNumber}
                onChange={(e) => setEditingVendor((prev) => ({ ...prev, gstNumber: e.target.value.toUpperCase().slice(0, 15) }))}
                className="h-8 text-xs bg-card border-input focus-visible:ring-ring font-semibold uppercase"
                maxLength={15}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="editVendorContact" className="text-xs font-bold text-foreground">
                Contact Number <span className="text-red-500">*</span>
              </Label>
              <Input
                id="editVendorContact"
                placeholder="e.g. 9876543210"
                inputMode="numeric"
                value={editingVendor.contactNumber}
                onChange={(e) => setEditingVendor((prev) => ({ ...prev, contactNumber: e.target.value.replace(/\D/g, "").slice(0, 10) }))}
                className="h-8 text-xs bg-card border-input focus-visible:ring-ring font-semibold"
                maxLength={10}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="editVendorEmail" className="text-xs font-bold text-foreground">Email (Optional)</Label>
              <Input
                id="editVendorEmail"
                type="email"
                placeholder="e.g. vendor@example.com"
                value={editingVendor.emailId}
                onChange={(e) => setEditingVendor((prev) => ({ ...prev, emailId: e.target.value.trim() }))}
                className="h-8 text-xs bg-card border-input focus-visible:ring-ring font-semibold"
              />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0 border-t border-border pt-3">
            <Button
              variant="outline"
              onClick={() => setOpenEditVendorModal(false)}
              className="text-xs h-8 cursor-pointer border-input font-bold"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSaveEditVendor}
              disabled={isSavingVendor}
              className="text-xs h-8 cursor-pointer font-bold gap-2"
            >
              {isSavingVendor && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Vendor Modal */}
      <Dialog open={openVendorModal} onOpenChange={setOpenVendorModal}>
        <DialogContent className="sm:max-w-sm bg-card border border-border rounded-xl p-5 shadow-xl">
          <DialogHeader className="border-b border-border pb-2">
            <DialogTitle className="text-base font-bold text-foreground tracking-tight">Add New Vendor</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 my-2">
            {addVendorError && (
              <div className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {addVendorError}
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="vendorCode" className="text-xs font-bold text-foreground">Vendor Code (auto-generated)</Label>
              <Input
                id="vendorCode"
                value={isPreviewingVendorCode ? "Calculating..." : previewedVendorCode || "—"}
                disabled
                className="h-8 text-xs font-semibold bg-muted text-muted-foreground cursor-not-allowed"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="vendorName" className="text-xs font-bold text-foreground">
                Vendor Name <span className="text-red-500">*</span>
              </Label>
              <Input
                id="vendorName"
                placeholder="e.g. Acme Corp Industries"
                value={newVendor.vendorName}
                onChange={(e) => setNewVendor((prev) => ({ ...prev, vendorName: e.target.value }))}
                className="h-8 text-xs bg-card border-input focus-visible:ring-ring font-semibold"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="vendorGst" className="text-xs font-bold text-foreground">
                GST Number <span className="text-red-500">*</span>
              </Label>
              <Input
                id="vendorGst"
                placeholder="e.g. 27AAAAA0000A1Z5"
                value={newVendor.gstNumber}
                onChange={(e) => setNewVendor((prev) => ({ ...prev, gstNumber: e.target.value.toUpperCase().slice(0, 15) }))}
                className="h-8 text-xs bg-card border-input focus-visible:ring-ring font-semibold uppercase"
                maxLength={15}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="vendorContact" className="text-xs font-bold text-foreground">
                Contact Number <span className="text-red-500">*</span>
              </Label>
              <Input
                id="vendorContact"
                placeholder="e.g. 9876543210"
                inputMode="numeric"
                value={newVendor.contactNumber}
                onChange={(e) => setNewVendor((prev) => ({ ...prev, contactNumber: e.target.value.replace(/\D/g, "").slice(0, 10) }))}
                className="h-8 text-xs bg-card border-input focus-visible:ring-ring font-semibold"
                maxLength={10}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="vendorEmail" className="text-xs font-bold text-foreground">Email (Optional)</Label>
              <Input
                id="vendorEmail"
                type="email"
                placeholder="e.g. vendor@example.com"
                value={newVendor.emailId}
                onChange={(e) => setNewVendor((prev) => ({ ...prev, emailId: e.target.value.trim() }))}
                className="h-8 text-xs bg-card border-input focus-visible:ring-ring font-semibold"
              />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0 border-t border-border pt-3">
            <Button
              variant="outline"
              onClick={() => setOpenVendorModal(false)}
              className="text-xs h-8 cursor-pointer border-input font-bold"
            >
              Cancel
            </Button>
            <Button
              onClick={handleAddVendor}
              className="text-xs h-8 cursor-pointer font-bold"
            >
              Add Vendor
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mismatch Fix Tool — remaps an item/vendor name used on real indents (that doesn't
          match anything in Master) onto an actual Master entry, in one shot across every
          affected record. */}
      <Dialog open={openMismatchModal !== null} onOpenChange={(v) => !v && setOpenMismatchModal(null)}>
        <DialogContent className="sm:max-w-2xl bg-white border border-[#c3cedb] rounded-xl p-6 shadow-xl max-h-[85vh] flex flex-col">
          <DialogHeader className="border-b border-[#dbe3ec] pb-2 shrink-0">
            <DialogTitle className="text-lg font-bold text-[#0c1320] tracking-tight">
              {openMismatchModal === "vendors" ? "Fix Mismatched Vendor Names" : "Fix Mismatched Item Names"}
            </DialogTitle>
            <p className="text-xs text-[#4b5a6e] font-medium mt-1">
              {openMismatchModal === "vendors"
                ? "These vendor names appear on real Negotiation/Update-3-Vendors records but don't match anything in Vendor Master. Map each one to the correct Master entry — every affected record is updated in one go."
                : "These item names appear on real indents but don't match anything in Item Master. Map each one to the correct Master entry — every affected indent is updated in one go."}
            </p>
          </DialogHeader>

          <div className="flex-grow overflow-y-auto min-h-0 my-3 space-y-2">
            {isLoadingMismatch ? (
              <div className="flex items-center justify-center py-12 text-[#64748b] text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Scanning indents…
              </div>
            ) : (() => {
              const rows = openMismatchModal === "vendors" ? mismatchData.unmatchedVendors : mismatchData.unmatchedItems;
              const total = openMismatchModal === "vendors" ? mismatchData.totalUnmatchedVendors : mismatchData.totalUnmatchedItems;
              if (rows.length === 0) {
                return (
                  <div className="text-center py-12 text-[#64748b] text-sm font-semibold">
                    Nothing to fix — every {openMismatchModal === "vendors" ? "vendor" : "item"} name in use matches Master. 🎉
                  </div>
                );
              }
              const targetOptions = openMismatchModal === "vendors"
                ? (data.vendors || []).map((v: VendorRecord) => ({
                    id: v.id,
                    label: `${v.vendorName}${v.vendorCode ? ` (${v.vendorCode})` : ""}`,
                  }))
                : mismatchItemOptions.map((i: ItemRecord) => ({
                    id: i.id,
                    label: `${i.itemName} — ${i.category}${i.itemCode ? ` (${i.itemCode})` : ""}`,
                  }));
              return (
                <>
                  {total > rows.length && (
                    <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 font-semibold mb-2">
                      Showing the top {rows.length} of {total}, sorted by how many indents each one affects. Fix these, then reopen this tool for the next batch.
                    </div>
                  )}
                  {rows.map((row) => (
                    <div key={row.name} className="border border-[#dbe3ec] rounded-lg p-3 bg-[#f4f7fa]/60 flex flex-col gap-2">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-bold text-[#172030]">{row.name}</div>
                          <div className="text-[11px] text-[#64748b] font-semibold">
                            {row.count} indent{row.count === 1 ? "" : "s"} &middot; {row.indentNos.slice(0, 4).join(", ")}{row.indentNos.length > 4 ? ` +${row.indentNos.length - 4} more` : ""}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <SearchSelect
                          options={targetOptions}
                          value={remapSelections[row.name] || ""}
                          onChange={(id) => setRemapSelections((prev) => ({ ...prev, [row.name]: id }))}
                          placeholder={openMismatchModal === "vendors" ? "Map to Vendor Master entry…" : "Map to Item Master entry…"}
                          searchPlaceholder={openMismatchModal === "vendors" ? "Search vendors…" : "Search items…"}
                        />
                        <Button
                          size="sm"
                          disabled={!remapSelections[row.name] || applyingRemapFor === row.name}
                          onClick={() =>
                            openMismatchModal === "vendors"
                              ? handleApplyVendorRename(row.name, row.indentNos)
                              : handleApplyItemRename(row.name, row.indentNos)
                          }
                          className="h-9 px-3 bg-[#172030] hover:bg-[#263241] text-white text-xs font-bold rounded-md cursor-pointer gap-1.5 shrink-0"
                        >
                          {applyingRemapFor === row.name && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Apply
                        </Button>
                      </div>
                    </div>
                  ))}
                </>
              );
            })()}
          </div>

          <DialogFooter className="gap-2 sm:gap-0 border-t border-[#dbe3ec] pt-3 shrink-0">
            <p className="text-[11px] text-[#64748b] font-medium mr-auto self-center">
              Not in Master yet? Add it under {openMismatchModal === "vendors" ? '"Add Vendor"' : '"Add Item"'} first, then come back here to map it.
            </p>
            <Button
              variant="outline"
              onClick={() => setOpenMismatchModal(null)}
              className="text-xs h-9 rounded-lg cursor-pointer border-[#c3cedb] font-bold"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
