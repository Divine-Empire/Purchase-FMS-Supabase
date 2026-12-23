"use client";

import React, { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { ChevronRight, ShieldAlert } from "lucide-react";
import { cn, isWarrantyExpiringSoon } from "@/lib/utils";
import PaginatedTable from "@/components/paginated-table";
import type { ColumnOption } from "@/components/column-selector";

interface WarrantyClaimTableProps {
  rows: any[];
  emptyText: string;
  visibleColumns: readonly ColumnOption[];
  renderCell: (data: any, key: string) => React.ReactNode;
  /** Omit for view-only tabs (Expired, History). */
  action?: { label: string; onClick: (record: any) => void };
  highlightExpiring?: boolean;
  page: number;
  pageSize: number;
  /** Number of indent groups (server pages by indent). */
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  loading?: boolean;
}

// Rows arrive ordered by indent from pfms_warranty_claim_page; one group = one indent.
export default function WarrantyClaimTable({
  rows, emptyText, visibleColumns, renderCell, action, highlightExpiring,
  page, pageSize, totalCount, onPageChange, onPageSizeChange, loading,
}: WarrantyClaimTableProps) {
  const groups = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const r of rows) {
      const k = r.data.indentNo || "-";
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(r);
    }
    return [...map].map(([indentNo, items]) => ({ indentNo, items }));
  }, [rows]);
  // Groups start collapsed; user expands per indent.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setExpanded((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  if (!loading && rows.length === 0) {
    return (
      <div className="h-full flex items-center justify-center rounded-xl border border-border bg-card text-center py-12 text-muted-foreground">
        <div>
          <ShieldAlert className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="text-lg font-medium text-foreground">{emptyText}</p>
        </div>
      </div>
    );
  }

  const colSpan = visibleColumns.length + (action ? 1 : 0);

  return (
    <PaginatedTable
      items={groups}
      getRowKey={(g) => g.indentNo}
      recordLabel="indents"
      pageSizeOptions={[25, 50, 100]}
      fillHeight
      server={{ page, pageSize, totalCount, onPageChange, onPageSizeChange, loading }}
      renderHeader={() => (
        <TableRow className="bg-accent hover:bg-accent border-none">
          {action && (
            <TableHead className="sticky top-0 left-0 z-30 bg-accent text-accent-foreground w-[100px] border-b border-border text-center px-4 py-3 font-bold uppercase text-[11px] tracking-wider whitespace-nowrap">
              Actions
            </TableHead>
          )}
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
      renderRow={(g) => (
        <>
          <TableRow className="bg-muted hover:bg-muted/70">
            <TableCell colSpan={colSpan} className="border-b border-border p-0 text-left">
              <button
                type="button"
                aria-expanded={expanded.has(g.indentNo)}
                onClick={() => toggle(g.indentNo)}
                className="sticky left-0 inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold text-foreground cursor-pointer focus-visible:outline-2 focus-visible:outline-ring"
              >
                <ChevronRight className={cn("w-4 h-4 transition-transform", expanded.has(g.indentNo) && "rotate-90")} />
                {g.indentNo}
                <span className="rounded-full bg-card border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {g.items.length} serial{g.items.length > 1 ? "s" : ""}
                </span>
              </button>
            </TableCell>
          </TableRow>
          {expanded.has(g.indentNo) && g.items.map((rec: any) => {
            const isCritical = highlightExpiring && isWarrantyExpiringSoon(rec.data.warrantyEnd);
            return (
              <TableRow
                key={rec.id}
                className={cn(
                  "transition-colors border-b border-border last:border-0",
                  isCritical ? "bg-red-50 hover:bg-red-100/80" : "bg-card hover:bg-accent/30"
                )}
              >
                {action && (
                  <TableCell className={cn("sticky left-0 z-10 border-b border-border text-center px-4 py-2 whitespace-nowrap", isCritical ? "bg-red-50" : "bg-card")}>
                    <Button
                      size="sm"
                      className="bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground shadow-sm h-8 px-3 text-[11px] font-semibold cursor-pointer"
                      onClick={() => action.onClick(rec)}
                    >
                      {action.label}
                    </Button>
                  </TableCell>
                )}
                {visibleColumns.map((col) => (
                  <TableCell key={col.key} className="border-b border-border px-4 py-2 text-center text-foreground whitespace-nowrap">
                    {renderCell(rec.data, col.key)}
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
        </>
      )}
    />
  );
}
