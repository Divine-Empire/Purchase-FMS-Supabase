"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { ShieldAlert } from "lucide-react";
import { cn, isWarrantyExpiringSoon } from "@/lib/utils";
import PaginatedTable from "@/components/paginated-table";
import type { ColumnOption } from "@/components/column-selector";

interface WarrantyClaimPendingProps {
  rows: any[];
  mode: "pending" | "closurePending";
  visibleColumns: readonly ColumnOption[];
  renderCell: (data: any, key: string) => React.ReactNode;
  onAction: (record: any) => void;
  fillHeight?: boolean;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  loading?: boolean;
}

export default function WarrantyClaimPending({
  rows,
  mode,
  visibleColumns,
  renderCell,
  onAction,
  fillHeight,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: WarrantyClaimPendingProps) {
  if (!loading && rows.length === 0) {
    return (
      <div className="h-full flex items-center justify-center rounded-xl border border-border bg-card text-center py-12 text-muted-foreground">
        <div>
          <ShieldAlert className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="text-lg font-medium text-foreground">
            {mode === "pending" ? "No pending Warranty Claims" : "No pending closures"}
          </p>
        </div>
      </div>
    );
  }

  return (
    <PaginatedTable
      items={rows}
      getRowKey={(r) => r.id}
      recordLabel="records"
      pageSizeOptions={[25, 50, 100]}
      fillHeight={fillHeight}
      server={{
        page,
        pageSize,
        totalCount,
        onPageChange,
        onPageSizeChange,
        loading,
      }}
      renderHeader={() => (
        <TableRow className="bg-accent hover:bg-accent border-none">
          <TableHead className="sticky top-0 left-0 z-30 bg-accent text-accent-foreground w-[100px] border-b border-border text-center px-4 py-3 font-bold uppercase text-[11px] tracking-wider whitespace-nowrap">
            Actions
          </TableHead>
          {visibleColumns.map((c) => (
            <TableHead
              key={c.key}
              className="sticky top-0 z-20 bg-accent text-accent-foreground border-b border-border text-center px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider"
            >
              {c.label}
            </TableHead>
          ))}
        </TableRow>
      )}
      renderRow={(rec) => {
        const isCritical = mode === "pending" && isWarrantyExpiringSoon(rec.data.warrantyEnd);
        return (
          <TableRow
            className={cn(
              "transition-colors border-b border-border last:border-0",
              isCritical
                ? "bg-red-50 hover:bg-red-100/80"
                : "odd:bg-card even:bg-muted/30 hover:bg-accent/30"
            )}
          >
            <TableCell
              className={cn(
                "sticky left-0 z-10 border-b border-border text-center px-4 py-2 whitespace-nowrap",
                isCritical ? "bg-red-50" : "bg-card"
              )}
            >
              <Button
                size="sm"
                className="bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground shadow-sm h-8 px-3 text-[11px] font-semibold cursor-pointer"
                onClick={() => onAction(rec)}
              >
                {mode === "closurePending" ? "Update" : "Claim"}
              </Button>
            </TableCell>
            {visibleColumns.map((col) => (
              <TableCell
                key={col.key}
                className="border-b border-border px-4 py-2 text-center text-foreground whitespace-nowrap"
              >
                {renderCell(rec.data, col.key)}
              </TableCell>
            ))}
          </TableRow>
        );
      }}
    />
  );
}
