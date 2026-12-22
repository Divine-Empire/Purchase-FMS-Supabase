"use client";

import React from "react";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { ShieldAlert } from "lucide-react";
import PaginatedTable from "@/components/paginated-table";
import type { ColumnOption } from "@/components/column-selector";

interface WarrantyClaimHistoryProps {
  history: any[];
  visibleColumns: readonly ColumnOption[];
  renderCell: (data: any, key: string) => React.ReactNode;
  fillHeight?: boolean;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  loading?: boolean;
}

export default function WarrantyClaimHistory({
  history,
  visibleColumns,
  renderCell,
  fillHeight,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: WarrantyClaimHistoryProps) {
  if (!loading && history.length === 0) {
    return (
      <div className="h-full flex items-center justify-center rounded-xl border border-border bg-card text-center py-12 text-muted-foreground">
        <div>
          <ShieldAlert className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="text-lg font-medium text-foreground">No completed Warranty Claims</p>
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
      renderRow={(rec) => (
        <TableRow className="odd:bg-card even:bg-muted/30 hover:bg-accent/30 transition-colors border-b border-border last:border-0">
          {visibleColumns.map((col) => (
            <TableCell
              key={col.key}
              className="border-b border-border px-4 py-2 text-center text-foreground whitespace-nowrap"
            >
              {renderCell(rec.data, col.key)}
            </TableCell>
          ))}
        </TableRow>
      )}
    />
  );
}
