"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useWorkflow } from "@/lib/workflow-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LayoutGrid, Search, PlusCircle, ClipboardList, History as HistoryIcon, Loader2, SlidersHorizontal, X } from "lucide-react";
import { cn, formatDateTimeDash } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import CreateIndentPending from "./create-indent-pending";
import CreateIndentHistory from "./create-indent-history";

const PENDING_COLUMNS = [
  { key: "actions", label: "Actions" },
  { key: "indentNumber", label: "Indent" },
  { key: "createdAt", label: "Indent Creation Date" },
  { key: "createdBy", label: "Created By" },
  { key: "category", label: "Category" },
  { key: "warehouseLocation", label: "Warehouse" },
  { key: "leadTime", label: "Lead Time" },
  { key: "itemName", label: "Item" },
  { key: "quantity", label: "Qty" },
  { key: "uom", label: "UOM" },
  { key: "itemCode", label: "Item Code" },
  { key: "status", label: "Status" },
  { key: "attachment", label: "Attachment" },
] as const;

const HISTORY_COLUMNS = [
  { key: "indentNumber", label: "Indent" },
  { key: "createdAt", label: "Indent Creation Date" },
  { key: "createdBy", label: "Created By" },
  { key: "category", label: "Category" },
  { key: "warehouseLocation", label: "Warehouse" },
  { key: "leadTime", label: "Lead Time" },
  { key: "itemName", label: "Item" },
  { key: "quantity", label: "Qty" },
  { key: "uom", label: "UOM" },
  { key: "itemCode", label: "Item Code" },
  { key: "status", label: "Status" },
  { key: "attachment", label: "Attachment" },
] as const;

// Shared cell renderer for both the Pending and History tables (see create-indent-pending.tsx /
// create-indent-history.tsx) â€” keeps the leadTime/attachment/status formatting in one place.
export function renderIndentCell(data: any, key: string): React.ReactNode {
  const val = data?.[key];
  if (key === "leadTime") return val ? `${val} days` : "-";
  if (key === "createdAt") return formatDateTimeDash(val);
  if (key === "attachment") {
    if (!val) return "-";
    return (
      <a href={val} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline font-semibold">
        View
      </a>
    );
  }
  if (key === "status") {
    const completed = val === "completed" || val === "approved";
    return (
      <span className={cn(
        "inline-flex px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide",
        completed ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"
      )}>
        {val || "-"}
      </span>
    );
  }
  if (!val && val !== 0) return "-";
  return String(val);
}

export default function Stage1() {
  const { setIndentCounter } = useWorkflow();
  const { role, records: recordsAccess } = useAuth();

  const [pendingRows, setPendingRows] = useState<any[]>([]);
  const [historyRows, setHistoryRows] = useState<any[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [historyCount, setHistoryCount] = useState(0);
  const [pendingPage, setPendingPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [pendingPageSize, setPendingPageSize] = useState(25);
  const [historyPageSize, setHistoryPageSize] = useState(25);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");
  const [searchTerm, setSearchTerm] = useState("");
  const [openCreateModal, setOpenCreateModal] = useState(false);
  const [indentFilter, setIndentFilter] = useState<"no_filter" | "increasing" | "decreasing">("no_filter");
  const warehouseOptions = useWarehouseOptions();
  const [locationFilter, setLocationFilter] = useState("All");
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [filterDialogOpen, setFilterDialogOpen] = useState(false);
  const activeFilterCount = (indentFilter !== "no_filter" ? 1 : 0) + (locationFilter !== "All" ? 1 : 0);

  // Column show/hide, persisted per tab (see sql-queries/STAGE_UI_PERFORMANCE_PATTERN.md section 1).
  const pendingColumnPanel = useColumnVisibility("pfms_create_indent_cols_pending", PENDING_COLUMNS);
  const historyColumnPanel = useColumnVisibility("pfms_create_indent_cols_history", HISTORY_COLUMNS);
  const columnPanel = activeTab === "pending" ? pendingColumnPanel : historyColumnPanel;
  const PENDING_ACTIONS_KEY = useMemo(() => new Set(["actions"]), []);
  const visiblePendingColumnsList = useMemo(
    () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
    [pendingColumnPanel.visible]
  );
  const visibleHistoryColumnsList = useMemo(
    () => HISTORY_COLUMNS.filter((c) => historyColumnPanel.visible[c.key] !== false),
    [historyColumnPanel.visible]
  );

  const debouncedSearch = useDebounce(searchTerm, 400);

  // Any filter change invalidates both tabs' current page (server-side filtering/pagination â€”
  // see app/api/create-indent/route.ts's pfms_create_indent_page/_counts RPCs).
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
    fetch(`/api/create-indent?${qs}`, { signal: controller.signal })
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
  }, [activeTab, pendingPage, historyPage, pendingPageSize, historyPageSize, debouncedSearch, locationFilter, indentFilter, refreshNonce, role, recordsAccess]);

  // Bumps refreshNonce to re-fetch the active tab + both counts after a create/update â€”
  // kept async (not awaited by its effect) so callers can still `await fetchData()`.
  const fetchData = async () => {
    setRefreshNonce((n) => n + 1);
  };

  return (
    <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)} className="w-full flex-1 flex flex-col min-h-0 gap-2">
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
                <HistoryIcon className="w-5 h-5 opacity-80 shrink-0" />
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
              onHideAll={() => columnPanel.hideAll(activeTab === "pending" ? PENDING_ACTIONS_KEY : undefined)}
            />

            {activeTab === "pending" && (
              <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto">
                <Button
                  onClick={() => setOpenCreateModal(true)}
                  className="h-9 px-3 gap-1.5 bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-medium transition-colors"
                >
                  <PlusCircle className="w-4 h-4" />
                  Create Indent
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

        <div className="flex-1 min-h-0">
          <TabsContent value="pending" className="mt-0 outline-none h-full">
            <CreateIndentPending
              pending={pendingRows}
              fetchData={fetchData}
              openCreateModal={openCreateModal}
              setOpenCreateModal={setOpenCreateModal}
              columns={visiblePendingColumnsList}
              page={pendingPage}
              pageSize={pendingPageSize}
              totalCount={pendingCount}
              onPageChange={setPendingPage}
              onPageSizeChange={(s) => { setPendingPageSize(s); setPendingPage(1); }}
              loading={isLoading && activeTab === "pending"}
            />
          </TabsContent>

          <TabsContent value="history" className="mt-0 outline-none h-full">
            <CreateIndentHistory
              history={historyRows}
              columns={visibleHistoryColumnsList}
              page={historyPage}
              pageSize={historyPageSize}
              totalCount={historyCount}
              onPageChange={setHistoryPage}
              onPageSizeChange={(s) => { setHistoryPageSize(s); setHistoryPage(1); }}
              loading={isLoading && activeTab === "history"}
            />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
