"use client";

import React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import PaginatedTable from "@/components/paginated-table";
import { cn, formatDateTimeDash } from "@/lib/utils";

const formatDateDash = (date: any) => formatDateTimeDash(date);

interface Update3VendorsPendingProps {
  pending: any[];
  selectedIds: Set<string>;
  toggleSelection: (record: any) => void;
  toggleSelectAll: () => void;
  columns: readonly { readonly key: string; readonly label: string }[];
  editedQuantities: Record<string, string>;
  setEditedQuantities: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function Update3VendorsPending({
  pending,
  selectedIds,
  toggleSelection,
  toggleSelectAll,
  columns,
  editedQuantities,
  setEditedQuantities,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: Update3VendorsPendingProps) {
  const allPageSelected = pending.length > 0 && pending.every((r) => selectedIds.has(r.id));
  const somePageSelected = !allPageSelected && pending.some((r) => selectedIds.has(r.id));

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
              onCheckedChange={toggleSelectAll}
              aria-label="Select all records on this page"
            />
          </th>
          {columns.map((col) => (
            <th
              key={col.key}
              className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap text-[11px] tracking-wider uppercase text-center"
            >
              {col.label}
            </th>
          ))}
        </tr>
      )}
      renderRow={(record: any) => {
        const isSelected = selectedIds.has(record.id);
        return (
          <tr
            className={cn(
              "cursor-pointer transition-colors border-b border-border",
              isSelected
                ? "bg-indigo-50/40 text-indigo-950 font-medium"
                : "even:bg-muted/30 hover:bg-accent/30 text-foreground"
            )}
            onClick={() => toggleSelection(record)}
          >
            <td
              className={cn(
                "w-[46px] sticky left-0 z-20 border-b border-border px-3 py-2 text-center",
                isSelected ? "bg-indigo-50/60" : "bg-card"
              )}
              onClick={(e) => e.stopPropagation()}
            >
              <Checkbox checked={isSelected} onCheckedChange={() => toggleSelection(record)} />
            </td>
            {columns.map((col) => {
              const isEditingApprovedQty = col.key === "approvedQty" && isSelected;
              const val = record.data[col.key];
              return (
                <td
                  key={col.key}
                  className={cn(
                    "border-b border-border px-4 py-2 text-center whitespace-nowrap",
                    col.key === "indentNumber" && "font-mono font-bold text-foreground"
                  )}
                  onClick={(e) => {
                    if (isEditingApprovedQty) e.stopPropagation();
                  }}
                >
                  {isEditingApprovedQty ? (
                    <Input
                      type="number"
                      className="w-24 h-8 text-sm px-2 bg-card border-indigo-200 mx-auto"
                      value={editedQuantities[record.id] !== undefined ? editedQuantities[record.id] : (val ?? "")}
                      onChange={(e) =>
                        setEditedQuantities((prev) => ({
                          ...prev,
                          [record.id]: e.target.value,
                        }))
                      }
                    />
                  ) : col.key === "leadTime" ? (
                    `${val || 0} days`
                  ) : col.key === "planned2" || col.key === "actual2" ? (
                    formatDateDash(val)
                  ) : col.key === "img" ? (
                    val ? (
                      <a
                        href={val}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary hover:underline font-medium"
                        onClick={(e) => e.stopPropagation()}
                      >
                        View
                      </a>
                    ) : (
                      "-"
                    )
                  ) : val !== "" && val !== null && val !== undefined ? (
                    String(val)
                  ) : (
                    "-"
                  )}
                </td>
              );
            })}
          </tr>
        );
      }}
    />
  );
}
