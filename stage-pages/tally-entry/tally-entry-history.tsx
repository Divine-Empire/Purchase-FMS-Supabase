"use client";

import React from "react";
import PaginatedTable from "@/components/paginated-table";
import { cn } from "@/lib/utils";

interface TallyEntryHistoryProps {
  completed: any[];
  columns: readonly { readonly key: string; readonly label: string }[];
  safeValue: (record: any, key: string) => React.ReactNode;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function TallyEntryHistory({
  completed,
  columns,
  safeValue,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: TallyEntryHistoryProps) {
  return (
    <PaginatedTable
      items={completed}
      getRowKey={(rec: any) => rec.id}
      recordLabel="records"
      pageSizeOptions={[25, 50, 100]}
      fillHeight
      server={{ page, pageSize, totalCount, onPageChange, onPageSizeChange, loading }}
      renderHeader={() => (
        <tr className="hover:bg-transparent border-none bg-accent text-accent-foreground">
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
      renderRow={(rec: any) => (
        <tr className="odd:bg-card even:bg-muted/30 hover:bg-accent/30 transition-colors">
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
      )}
    />
  );
}
