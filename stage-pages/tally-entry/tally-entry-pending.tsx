"use client";

import React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import PaginatedTable from "@/components/paginated-table";
import { cn } from "@/lib/utils";

interface TallyEntryPendingProps {
  pending: any[];
  selectedIds: string[];
  onToggleRecord: (record: any) => void;
  onToggleAll: () => void;
  columns: readonly { readonly key: string; readonly label: string }[];
  safeValue: (record: any, key: string) => React.ReactNode;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function TallyEntryPending({
  pending,
  selectedIds,
  onToggleRecord,
  onToggleAll,
  columns,
  safeValue,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: TallyEntryPendingProps) {
  const selectedSet = new Set(selectedIds);
  const allPageSelected = pending.length > 0 && pending.every((r) => selectedSet.has(r.id));
  const somePageSelected = !allPageSelected && pending.some((r) => selectedSet.has(r.id));

  return (
    <PaginatedTable
      items={pending}
      getRowKey={(rec: any) => rec.id}
      recordLabel="records"
      pageSizeOptions={[25, 50, 100]}
      fillHeight
      server={{ page, pageSize, totalCount, onPageChange, onPageSizeChange, loading }}
      renderHeader={() => (
        <tr className="hover:bg-transparent border-none bg-accent text-accent-foreground">
          <th className="sticky left-0 z-40 bg-accent w-[46px] border-b border-border px-3 py-3 text-center">
            <Checkbox
              checked={allPageSelected ? true : somePageSelected ? "indeterminate" : false}
              onCheckedChange={onToggleAll}
              aria-label="Select all records on this page"
            />
          </th>
          {columns.map((c) => (
            <th
              key={c.key}
              className="bg-accent border-b border-border text-center px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider"
            >
              {c.label}
            </th>
          ))}
        </tr>
      )}
      renderRow={(rec: any) => {
        const isSelected = selectedSet.has(rec.id);
        return (
          <tr className={cn("odd:bg-card even:bg-muted/30 hover:bg-accent/30 transition-colors", isSelected && "bg-indigo-50/40")}>
            <td
              className={cn(
                "sticky left-0 z-20 border-b border-border px-3 py-2 text-center",
                isSelected ? "bg-indigo-50" : "bg-card"
              )}
            >
              <Checkbox checked={isSelected} onCheckedChange={() => onToggleRecord(rec)} aria-label={`Select ${rec.id}`} />
            </td>
            {columns.map((col) => (
              <td
                key={col.key}
                className={cn(
                  "border-b border-border px-4 py-2 text-center text-foreground whitespace-nowrap",
                  (col.key === "indentNumber" || col.key === "poNumber" || col.key === "receiptLiftNumber") && "font-mono"
                )}
              >
                {safeValue(rec, col.key)}
              </td>
            ))}
          </tr>
        );
      }}
    />
  );
}
