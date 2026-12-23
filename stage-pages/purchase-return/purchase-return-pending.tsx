"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import PaginatedTable from "@/components/paginated-table";
import { cn } from "@/lib/utils";

interface PurchaseReturnPendingProps {
  pending: any[];
  onProcess: (record: any) => void;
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

export default function PurchaseReturnPending({
  pending,
  onProcess,
  columns,
  safeValue,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: PurchaseReturnPendingProps) {
  if (!loading && pending.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center border border-border rounded-lg bg-card p-10">
        <h3 className="text-lg font-semibold text-foreground">No pending returns</h3>
        <p className="text-muted-foreground mt-1 text-sm max-w-sm">
          All rejected items have been processed or there are no QC rejections currently.
        </p>
      </div>
    );
  }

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
            <Button variant="outline" size="sm" onClick={() => onProcess(rec)} className="h-7 px-3 text-xs">
              Process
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
