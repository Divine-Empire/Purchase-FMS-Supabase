"use client";

import React from "react";
import PaginatedTable from "@/components/paginated-table";
import { cn } from "@/lib/utils";

interface ReturnApprovalHistoryProps {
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

const MONO = new Set(["indentNumber", "liftNo", "dnNumber"]);

export default function ReturnApprovalHistory({
  completed,
  columns,
  safeValue,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: ReturnApprovalHistoryProps) {
  return (
    <PaginatedTable
      items={completed}
      getRowKey={(rec: any) => rec.id}
      recordLabel="approvals"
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
                MONO.has(col.key) && "font-mono",
                col.key === "remarks" && "max-w-[220px] truncate"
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
