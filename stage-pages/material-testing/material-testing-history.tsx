"use client";

import React from "react";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import PaginatedTable from "@/components/paginated-table";
import type { ColumnOption } from "@/components/column-selector";

interface MaterialTestingHistoryProps {
  history: any[];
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

export default function MaterialTestingHistory({
  history,
  visibleColumns,
  safeValue,
  fillHeight,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: MaterialTestingHistoryProps) {
  if (!loading && history.length === 0) {
    return (
      <div className="h-full flex items-center justify-center rounded-xl border border-border bg-card text-center py-12 text-muted-foreground">
        <div>
          <h3 className="text-lg font-semibold text-foreground">No QC history found</h3>
          <p className="text-sm mt-1">Recent QC records will appear here.</p>
        </div>
      </div>
    );
  }

  return (
    <PaginatedTable
      items={history}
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
