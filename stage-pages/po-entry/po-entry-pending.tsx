"use client";

import React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { FileText, Shield, ShieldCheck } from "lucide-react";
import { cn, formatDateTimeDash } from "@/lib/utils";
import PaginatedTable from "@/components/paginated-table";
import type { ColumnOption } from "@/components/column-selector";

interface PoEntryPendingProps {
  pending: any[];
  selectedRecordIds: string[];
  toggleSelectAll: () => void;
  toggleSelectOne: (record: any) => void;
  visibleColumns: readonly ColumnOption[];
  getVendorData: (record: any) => any;
  paymentTermsList: { value: string; label: string }[];
  fillHeight?: boolean;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  loading?: boolean;
}

export default function PoEntryPending({
  pending,
  selectedRecordIds,
  toggleSelectAll,
  toggleSelectOne,
  visibleColumns,
  getVendorData,
  paymentTermsList,
  fillHeight,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: PoEntryPendingProps) {
  const allSelected = pending.length > 0 && pending.every((r) => selectedRecordIds.includes(r.id));
  const someSelected = !allSelected && pending.some((r) => selectedRecordIds.includes(r.id));

  if (!loading && pending.length === 0) {
    return (
      <div className="h-full flex items-center justify-center rounded-xl border border-border bg-card text-center py-12 text-muted-foreground">
        <div>
          <p className="text-lg font-medium">No pending PO entries</p>
          <p className="text-sm mt-1">All purchase orders are created!</p>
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
          <TableHead className="w-12 sticky top-0 z-20 bg-accent text-accent-foreground border-b border-border pl-4 py-3">
            <div className="flex items-center justify-start h-full">
              <Checkbox
                checked={allSelected ? true : someSelected ? "indeterminate" : false}
                onCheckedChange={toggleSelectAll}
              />
            </div>
          </TableHead>
          {visibleColumns.map((col) => (
            <TableHead
              key={col.key}
              className="sticky top-0 z-20 bg-accent text-accent-foreground border-b border-border px-4 py-3 text-[11px] font-bold uppercase whitespace-nowrap tracking-wider"
            >
              {col.label}
            </TableHead>
          ))}
        </TableRow>
      )}
      renderRow={(record) => {
        const v = getVendorData(record);
        const isSelected = selectedRecordIds.includes(record.id);
        return (
          <TableRow
            onClick={() => toggleSelectOne(record)}
            className={cn(
              "cursor-pointer transition-colors duration-150 border-b border-border last:border-0",
              isSelected
                ? "bg-sidebar-primary/10 text-foreground font-medium hover:bg-sidebar-primary/15"
                : "odd:bg-card even:bg-muted/30 hover:bg-accent/30 text-foreground"
            )}
          >
            <TableCell
              className="pl-4 py-3 border-b border-border"
              onClick={(e) => e.stopPropagation()}
            >
              <Checkbox
                checked={isSelected}
                onCheckedChange={() => toggleSelectOne(record)}
              />
            </TableCell>
            {visibleColumns.map((col) => {
              switch (col.key) {
                case "indentNumber":
                  return (
                    <TableCell key={col.key} className="text-sm font-bold text-foreground border-b border-border px-4 py-3 whitespace-nowrap">
                      {record.data.indentNumber || "-"}
                    </TableCell>
                  );
                case "planned4":
                  return (
                    <TableCell key={col.key} className="text-sm font-medium text-muted-foreground border-b border-border px-4 py-3 whitespace-nowrap">
                      {formatDateTimeDash(record.data.planned4)}
                    </TableCell>
                  );
                case "itemName":
                  return (
                    <TableCell key={col.key} className="text-sm font-medium text-foreground border-b border-border px-4 py-3 max-w-[260px] truncate" title={record.data.itemName}>
                      {record.data.itemName || "-"}
                    </TableCell>
                  );
                case "quantity":
                  return (
                    <TableCell key={col.key} className="text-sm font-medium text-foreground border-b border-border px-4 py-3 whitespace-nowrap">
                      {record.data.quantity || "-"}
                    </TableCell>
                  );
                case "vendor":
                  return (
                    <TableCell key={col.key} className="text-sm font-semibold text-foreground border-b border-border px-4 py-3 whitespace-nowrap">
                      {v.name}
                    </TableCell>
                  );
                case "rate":
                  return (
                    <TableCell key={col.key} className="text-sm font-semibold text-foreground border-b border-border px-4 py-3 whitespace-nowrap">
                      ₹{v.rate || "-"}
                    </TableCell>
                  );
                case "terms":
                  return (
                    <TableCell key={col.key} className="text-sm font-medium text-muted-foreground border-b border-border px-4 py-3 whitespace-nowrap">
                      {paymentTermsList.find((t) => t.value === v.terms)?.label || v.terms || "-"}
                    </TableCell>
                  );
                case "delivery":
                  return (
                    <TableCell key={col.key} className="text-sm font-medium text-muted-foreground border-b border-border px-4 py-3 whitespace-nowrap">
                      {v.delivery ? new Date(v.delivery).toLocaleDateString("en-IN") : "-"}
                    </TableCell>
                  );
                case "warranty":
                  return (
                    <TableCell key={col.key} className="px-4 border-b border-border whitespace-nowrap">
                      {v.warrantyType ? (
                        <div className="flex items-center gap-1.5 text-xs text-foreground bg-muted px-2.5 py-1 rounded-full w-fit border border-border font-semibold">
                          {v.warrantyType === "warranty" ? (
                            <Shield className="w-3.5 h-3.5 text-sidebar-primary" />
                          ) : (
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                          )}
                          <span className="capitalize">{v.warrantyType}</span>
                        </div>
                      ) : (
                        "-"
                      )}
                    </TableCell>
                  );
                case "attachment":
                  return (
                    <TableCell
                      key={col.key}
                      className="px-4 border-b border-border whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {v.attachment ? (
                        <a
                          href={typeof v.attachment === "string" ? v.attachment : undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-sidebar-primary hover:underline text-xs font-semibold"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span className="truncate max-w-24">
                            {typeof v.attachment === "string" ? "View File" : (v.attachment as any).name}
                          </span>
                        </a>
                      ) : (
                        "-"
                      )}
                    </TableCell>
                  );
                case "approvedBy":
                  return (
                    <TableCell key={col.key} className="text-sm font-semibold text-foreground border-b border-border px-4 py-3 whitespace-nowrap">
                      {v.approvedBy}
                    </TableCell>
                  );
                default:
                  return null;
              }
            })}
          </TableRow>
        );
      }}
    />
  );
}
