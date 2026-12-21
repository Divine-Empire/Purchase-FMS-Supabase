"use client";

import React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { AlertTriangle } from "lucide-react";
import PaginatedTable from "@/components/paginated-table";
import { cn, formatDateTimeDash } from "@/lib/utils";

const formatDateDash = (date: any) => formatDateTimeDash(date);

interface IndentApprovalPendingProps {
  pending: any[];
  selectedRecords: string[];
  toggleRecord: (record: any) => void;
  toggleAll: () => void;
  columns: readonly { readonly key: string; readonly label: string; readonly icon: any }[];
  // Item names (trimmed, lowercased) that exist in lto_items — the shared Lead-To-Order/
  // OTP/Service item catalog, now PFMS's catalog too (see app/api/dropdowns/route.ts).
  // Indents raised automatically from OTP (otp_indent_creation, via lib/pfms.ts's
  // tryCreatePfmsIndent) can still carry an item name that was never added to the catalog
  // at all. Those rows still land here (visible, not silently dropped) so a purchaser can
  // see them, but can't be approved until fixed — see onFixItem (for a truly unregistered
  // name) and indent-approval.tsx's Resolve New Item modal (for a registered-but-still-
  // "New"/blank-code item).
  registeredItemNames: Set<string>;
  onFixItem: (record: any) => void;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function IndentApprovalPending({
  pending,
  selectedRecords,
  toggleRecord,
  toggleAll,
  columns: visibleColumns,
  registeredItemNames,
  onFixItem,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: IndentApprovalPendingProps) {
  return (
    <div className="mt-0 outline-none h-full flex flex-col overflow-hidden">
      <PaginatedTable
        items={pending}
        getRowKey={(rec: any) => rec.id}
        recordLabel="records"
        pageSizeOptions={[25, 50, 100]}
        fillHeight
        server={{ page, pageSize, totalCount, onPageChange, onPageSizeChange, loading }}
        renderHeader={() => (
          <tr className="hover:bg-transparent border-none bg-accent text-accent-foreground">
            <th className="w-12 sticky left-0 z-40 bg-accent border-b border-border px-4 py-3 whitespace-nowrap">
              <Checkbox
                checked={pending.length > 0 && selectedRecords.length === pending.length}
                onCheckedChange={toggleAll}
              />
            </th>
            {visibleColumns.map((col) => (
              <th key={col.key} className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider">
                <div className="flex items-center gap-2">
                  {col.icon && <col.icon className="w-4 h-4 opacity-70" />}
                  {col.label}
                </div>
              </th>
            ))}
          </tr>
        )}
        renderRow={(record: any) => {
          const isSelected = selectedRecords.includes(record.id);
          const isUnregistered = !registeredItemNames.has((record.data.itemName || "").trim().toLowerCase());
          return (
            <tr
              className={cn(
                "cursor-pointer transition-colors duration-150 border-b border-indigo-50/80 last:border-0",
                isUnregistered
                  ? "bg-red-50/70 hover:bg-red-50 text-slate-700"
                  : isSelected
                    ? "bg-indigo-50/40 text-indigo-950 font-medium"
                    : "odd:bg-white even:bg-indigo-50/10 hover:bg-indigo-50/20 text-slate-700"
              )}
              onClick={() => toggleRecord(record)}
            >
              <td className="w-12 sticky left-0 z-20 bg-card px-4 py-2" onClick={(e) => e.stopPropagation()}>
                <Checkbox checked={isSelected} onCheckedChange={() => toggleRecord(record)} />
              </td>
              {visibleColumns.map((col) => (
                <td key={col.key} className={cn(
                  "text-sm font-medium px-4 py-2",
                  col.key === "indentNumber" && "font-bold text-indigo-950",
                  col.key !== "indentNumber" && "text-slate-600"
                )}>
                  {col.key === "itemName" && isUnregistered ? (
                    <div className="flex items-center gap-2">
                      <span className="flex items-center gap-1 text-rose-700">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        {record.data.itemName || "-"}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[10px] font-bold border-rose-200 text-rose-700 hover:bg-rose-50"
                        onClick={(e) => {
                          e.stopPropagation();
                          onFixItem(record);
                        }}
                      >
                        Fix Item
                      </Button>
                    </div>
                  ) : col.key === "leadTime" ? (
                    `${record.data[col.key] || 0} days`
                  ) : col.key === "plannedDate" ? (
                    formatDateDash(record.data[col.key])
                  ) : (
                    record.data[col.key] || "-"
                  )}
                </td>
              ))}
            </tr>
          );
        }}
      />
    </div>
  );
}
