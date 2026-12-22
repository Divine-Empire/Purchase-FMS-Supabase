"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import PaginatedTable from "@/components/paginated-table";
import type { ColumnOption } from "@/components/column-selector";

interface MaterialTestingPendingProps {
  pending: any[];
  handleOpenForm: (record: any) => void;
  visibleColumns: readonly ColumnOption[];
  safeValue: (record: any, key: string) => React.ReactNode;
  fillHeight?: boolean;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  loading?: boolean;
}

export default function MaterialTestingPending({
  pending,
  handleOpenForm,
  visibleColumns,
  safeValue,
  fillHeight,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: MaterialTestingPendingProps) {
  if (!loading && pending.length === 0) {
    return (
      <div className="h-full flex items-center justify-center rounded-xl border border-border bg-card text-center py-12 text-muted-foreground">
        <div>
          <h3 className="text-lg font-semibold text-foreground">No pending QC checks</h3>
          <p className="text-sm mt-1 max-w-xs mx-auto">
            All items have been inspected or are not yet ready for QC.
          </p>
        </div>
      </div>
    );
  }

  return (
    <PaginatedTable
      items={pending}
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
          <TableHead className="sticky top-0 left-0 z-30 bg-accent text-accent-foreground px-4 py-3 font-bold border-b border-border text-[11px] uppercase tracking-wider w-28 whitespace-nowrap text-center">
            Actions
          </TableHead>
          {visibleColumns.map((col) => (
            <TableHead
              key={col.key}
              className="sticky top-0 z-20 bg-accent text-accent-foreground px-4 py-3 font-bold border-b border-border text-[11px] uppercase tracking-wider whitespace-nowrap text-center"
            >
              {col.label}
            </TableHead>
          ))}
        </TableRow>
      )}
      renderRow={(record) => (
        <TableRow className="odd:bg-card even:bg-muted/30 hover:bg-accent/30 transition-colors border-b border-border last:border-0 text-center">
          <TableCell className="sticky left-0 z-10 bg-card px-4 py-2 whitespace-nowrap border-b border-border text-center">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleOpenForm(record)}
              className="h-8 font-semibold px-3 text-xs cursor-pointer"
            >
              Perform QC
            </Button>
          </TableCell>
          {visibleColumns.map((col) => (
            <TableCell
              key={col.key}
              className="px-4 py-2.5 text-foreground whitespace-nowrap border-b border-border"
            >
              {safeValue(record, col.key)}
            </TableCell>
          ))}
        </TableRow>
      )}
    />
  );
}
