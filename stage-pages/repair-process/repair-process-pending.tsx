"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import PaginatedTable from "@/components/paginated-table";
import { cn } from "@/lib/utils";

interface RepairProcessPendingProps {
  pending: any[];
  onOpenForm: (record: any) => void;
  columns: readonly { readonly key: string; readonly label: string }[];
  safeValue: (record: any, key: string) => React.ReactNode;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

const MONO = new Set(["indentNumber", "liftNo"]);

export default function RepairProcessPending({
  pending,
  onOpenForm,
  columns,
  safeValue,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: RepairProcessPendingProps) {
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
          <th className="sticky left-0 z-40 bg-accent border-b border-border px-3 py-3 text-center font-bold uppercase text-[11px] tracking-wider">
            Actions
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
      renderRow={(rec: any) => (
        <tr className="odd:bg-card even:bg-muted/30 hover:bg-accent/30 transition-colors">
          <td className="sticky left-0 z-20 bg-card border-b border-border px-3 py-2 text-center">
            <Button variant="outline" size="sm" onClick={() => onOpenForm(rec)} className="h-7 px-3 text-xs whitespace-nowrap">
              Process Repair
            </Button>
          </td>
          {columns.map((col) => (
            <td
              key={col.key}
              className={cn(
                "border-b border-border px-4 py-2 text-center text-foreground whitespace-nowrap",
                MONO.has(col.key) && "font-mono"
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
