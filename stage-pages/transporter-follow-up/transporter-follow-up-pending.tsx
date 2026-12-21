"use client";

import React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import PaginatedTable from "@/components/paginated-table";
import { cn, formatDateTimeDash } from "@/lib/utils";

const formatDateDash = (date: any) => formatDateTimeDash(date);

interface TransporterFollowUpPendingProps {
  pending: any[];
  selectedRows: Set<string>;
  toggleAll: () => void;
  toggleRow: (record: any) => void;
  handleOpenForm: (record: any) => void;
  columns: readonly { readonly key: string; readonly label: string }[];
  safeValue: (val: any) => string;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function TransporterFollowUpPending({
  pending,
  selectedRows,
  toggleAll,
  toggleRow,
  handleOpenForm,
  columns,
  safeValue,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: TransporterFollowUpPendingProps) {
  const allPageSelected = pending.length > 0 && pending.every((r) => selectedRows.has(r.id));
  const somePageSelected = !allPageSelected && pending.some((r) => selectedRows.has(r.id));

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
          <th className="w-[46px] sticky left-0 z-40 bg-accent border-b border-border px-3 py-3 text-center">
            <Checkbox
              checked={allPageSelected ? true : somePageSelected ? "indeterminate" : false}
              onCheckedChange={toggleAll}
              aria-label="Select all records on this page"
            />
          </th>
          <th className="w-[110px] sticky left-[46px] z-40 bg-accent border-b border-border px-3 py-3 text-center font-bold uppercase text-[11px] tracking-wider shadow-[2px_0_5px_-2px_rgba(0,0,0,0.08)]">
            Actions
          </th>
          {columns.map((c) => (
            <th
              key={c.key}
              className="bg-accent border-b border-border px-4 py-3 text-center font-bold uppercase text-[11px] tracking-wider whitespace-nowrap"
            >
              {c.label}
            </th>
          ))}
        </tr>
      )}
      renderRow={(rec: any) => {
        const isSelected = selectedRows.has(rec.id);
        return (
          <tr
            className={cn(
              "even:bg-muted/30 hover:bg-accent/30 transition-colors border-b border-border",
              isSelected && "bg-indigo-50/40"
            )}
          >
            <td
              className={cn(
                "sticky left-0 z-20 border-b border-border px-3 py-2 text-center",
                isSelected ? "bg-indigo-50/60" : "bg-card"
              )}
            >
              <Checkbox checked={isSelected} onCheckedChange={() => toggleRow(rec)} />
            </td>
            <td
              className={cn(
                "sticky left-[46px] z-20 border-b border-border px-3 py-2 text-center shadow-[2px_0_5px_-2px_rgba(0,0,0,0.08)]",
                isSelected ? "bg-indigo-50/60" : "bg-card"
              )}
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleOpenForm(rec)}
                className="h-7 text-xs font-semibold px-2.5 border-indigo-200 text-indigo-700 bg-card hover:bg-indigo-50"
              >
                Follow-Up
              </Button>
            </td>
            {columns.map((c) => {
              const val = rec.data[c.key];
              if (c.key === "lrCopy") {
                return (
                  <td key={c.key} className="text-center border-b border-border px-4 py-2 whitespace-nowrap">
                    {val && String(val).trim() !== "" ? (
                      <a href={val} target="_blank" rel="noreferrer" className="text-primary hover:underline font-medium">
                        View
                      </a>
                    ) : (
                      "-"
                    )}
                  </td>
                );
              }
              if (["plannedDate", "expectedDeliveryDate", "lastFollowUpDate", "nextFollowUpDate"].includes(c.key)) {
                return (
                  <td key={c.key} className="text-center border-b border-border px-4 py-2 text-foreground whitespace-nowrap">
                    {formatDateDash(val)}
                  </td>
                );
              }
              return (
                <td
                  key={c.key}
                  className={cn(
                    "text-center border-b border-border px-4 py-2 text-foreground whitespace-nowrap",
                    (c.key === "indentNumber" || c.key === "poNumber" || c.key === "liftNo") && "font-mono"
                  )}
                >
                  {safeValue(val)}
                </td>
              );
            })}
          </tr>
        );
      }}
    />
  );
}
