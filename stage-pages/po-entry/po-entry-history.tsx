"use client";

import React from "react";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { FileText, Shield, ShieldCheck, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { parseSheetDate, formatDate, cn, formatDateTimeDash } from "@/lib/utils";
import PaginatedTable from "@/components/paginated-table";
import type { ColumnOption } from "@/components/column-selector";

const calculateDelay = (planned: any, actual: any) => {
  if (!planned || !actual) return "-";
  const pDate = parseSheetDate(planned);
  const aDate = parseSheetDate(actual);
  if (!pDate || !aDate) return "-";

  const diffMs = aDate.getTime() - pDate.getTime();
  if (diffMs <= 0) return "0";

  const diffHours = diffMs / (1000 * 60 * 60);
  const days = Math.floor(diffHours / 24);
  const hours = Math.floor(diffHours % 24);

  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days} day${days > 1 ? "s" : ""}`;
  }
  if (hours > 0) {
    return `${hours} hr${hours > 1 ? "s" : ""}`;
  }
  const mins = Math.floor(diffMs / (1000 * 60));
  return `${mins} min${mins !== 1 ? "s" : ""}`;
};

const formatGSTDisplay = (gst: any) => {
  if (!gst || gst === "-" || gst === "") return "-";
  const s = String(gst);
  if (s.includes("%")) return s;
  const n = parseFloat(s);
  if (!isNaN(n) && n > 0 && n < 1) {
    return `${Math.round(n * 100)}%`;
  }
  return s;
};

interface PoEntryHistoryProps {
  completed: any[];
  visibleColumns: readonly ColumnOption[];
  getVendorData: (record: any) => any;
  paymentTermsList: { value: string; label: string }[];
  isAdmin?: boolean;
  onEdit?: (record: any) => void;
  fillHeight?: boolean;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  loading?: boolean;
}

export default function PoEntryHistory({
  completed,
  visibleColumns,
  getVendorData,
  paymentTermsList,
  isAdmin,
  onEdit,
  fillHeight,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: PoEntryHistoryProps) {
  if (!loading && completed.length === 0) {
    return (
      <div className="h-full flex items-center justify-center rounded-xl border border-border bg-card text-center py-12 text-muted-foreground">
        <p className="text-lg font-medium">No completed POs</p>
      </div>
    );
  }

  return (
    <PaginatedTable
      items={completed}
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
          {isAdmin && (
            <TableHead className="sticky top-0 z-20 bg-accent text-accent-foreground border-b border-border px-4 py-3 text-[11px] font-bold uppercase tracking-wider whitespace-nowrap">
              Edit
            </TableHead>
          )}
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
        const delayVal = calculateDelay(record.data.planned4 || record.data.plannedDate, record.data.actual4 || record.data.actualDate);
        const poTotalNum = record.data.poTotal != null ? Number(record.data.poTotal) : null;

        return (
          <TableRow className="odd:bg-card even:bg-muted/30 hover:bg-accent/30 border-b border-border last:border-0 transition-colors text-foreground">
            {isAdmin && (
              <TableCell className="px-4 py-3 border-b border-border">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onEdit?.(record)}
                  className="h-7 px-2.5 text-xs font-semibold cursor-pointer"
                >
                  <Pencil className="w-3 h-3 mr-1" /> Edit
                </Button>
              </TableCell>
            )}
            {visibleColumns.map((col) => {
              switch (col.key) {
                case "itemDetails":
                  return (
                    <TableCell key={col.key} className="max-w-[220px] px-4 py-3 border-b border-border">
                      <div className="space-y-0.5">
                        <div className="font-bold text-foreground">{record.data.indentNumber || "-"}</div>
                        <div className="text-sm font-medium truncate text-foreground" title={record.data.itemName}>{record.data.itemName}</div>
                        <div className="text-xs font-medium text-muted-foreground">Qty: {record.data.quantity}</div>
                      </div>
                    </TableCell>
                  );
                case "planned4":
                  return (
                    <TableCell key={col.key} className="px-4 py-3 text-muted-foreground font-medium whitespace-nowrap border-b border-border">
                      {formatDateTimeDash(record.data.planned4)}
                    </TableCell>
                  );
                case "actual4":
                  return (
                    <TableCell key={col.key} className="px-4 py-3 text-muted-foreground font-medium whitespace-nowrap border-b border-border">
                      {formatDateTimeDash(record.data.actual4)}
                    </TableCell>
                  );
                case "delay":
                  return (
                    <TableCell
                      key={col.key}
                      className={cn(
                        "px-4 py-3 font-medium whitespace-nowrap border-b border-border",
                        delayVal !== "0" && delayVal !== "-" && "text-amber-700 font-bold",
                        delayVal === "0" && "text-emerald-700 font-semibold"
                      )}
                    >
                      {delayVal}
                    </TableCell>
                  );
                case "vendorInfo":
                  return (
                    <TableCell key={col.key} className="px-4 py-3 border-b border-border whitespace-nowrap">
                      <div className="space-y-0.5">
                        <div className="font-semibold text-foreground">{v.name}</div>
                        <div className="text-xs font-medium text-muted-foreground">Rate: ₹{v.rate || "-"}</div>
                      </div>
                    </TableCell>
                  );
                case "termsDelivery":
                  return (
                    <TableCell key={col.key} className="px-4 py-3 border-b border-border whitespace-nowrap">
                      <div className="space-y-0.5 text-sm">
                        <div className="flex items-center gap-1">
                          <span className="text-xs text-muted-foreground">Terms:</span>
                          <span className="font-medium text-foreground">{paymentTermsList.find((t) => t.value === v.terms)?.label || v.terms || "-"}</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="text-xs text-muted-foreground">Delivery:</span>
                          <span className={cn("font-medium text-foreground", !v.delivery && "text-muted-foreground")}>
                            {v.delivery ? formatDate(parseSheetDate(v.delivery)) : "-"}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                  );
                case "warrantyQuot":
                  return (
                    <TableCell key={col.key} className="px-4 py-3 border-b border-border whitespace-nowrap">
                      <div className="space-y-1">
                        {v.warrantyType ? (
                          <div className="flex items-center gap-1.5 text-xs text-foreground bg-muted px-2 py-0.5 rounded-full w-fit border border-border font-semibold">
                            {v.warrantyType === "warranty" ? (
                              <Shield className="w-3.5 h-3.5 text-sidebar-primary" />
                            ) : (
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                            )}
                            <span className="capitalize">{v.warrantyType}</span>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">-</span>
                        )}
                        {v.attachment && (
                          <a
                            href={typeof v.attachment === "string" ? v.attachment : undefined}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-sidebar-primary hover:underline text-[11px] font-semibold"
                          >
                            <FileText className="w-3 h-3" />
                            <span>Quot.</span>
                          </a>
                        )}
                      </div>
                    </TableCell>
                  );
                case "approvedBy":
                  return (
                    <TableCell key={col.key} className="px-4 py-3 border-b border-border whitespace-nowrap">
                      <div className="text-[11px]">
                        <div className="text-muted-foreground font-medium">Approved:</div>
                        <div className="font-semibold text-foreground truncate max-w-[120px]">{v.approvedBy}</div>
                      </div>
                    </TableCell>
                  );
                case "poDetails":
                  return (
                    <TableCell key={col.key} className="px-4 py-3 border-b border-border bg-muted/20 whitespace-nowrap">
                      <div className="space-y-0.5">
                        <div className="font-mono text-sm font-bold text-foreground">{record.data.poNumber || "-"}</div>
                        <div className="text-[11px] font-medium text-muted-foreground">HSN: {record.data.hsn || "-"}</div>
                        {record.data.poCopy && (
                          <a
                            href={typeof record.data.poCopy === "string" ? record.data.poCopy : undefined}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-emerald-600 hover:underline text-[11px] font-semibold"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>View PO Copy</span>
                          </a>
                        )}
                      </div>
                    </TableCell>
                  );
                case "financials":
                  return (
                    <TableCell key={col.key} className="px-4 py-3 border-b border-border bg-muted/20 whitespace-nowrap">
                      <div className="space-y-1 text-sm">
                        <div className="flex justify-between gap-4">
                          <span className="text-xs text-muted-foreground">Basic:</span>
                          <span className="font-semibold text-foreground">₹{record.data.basicValue !== "" ? record.data.basicValue : "-"}</span>
                        </div>
                        <div className="flex justify-between gap-4 border-t border-border pt-1">
                          <span className="text-xs font-bold text-emerald-700">GST: {formatGSTDisplay(record.data.gst)}</span>
                          <span className="font-bold text-emerald-700">Total: ₹{record.data.totalWithTax !== "" ? record.data.totalWithTax : "-"}</span>
                        </div>
                      </div>
                    </TableCell>
                  );
                case "totalAmount":
                  return (
                    <TableCell key={col.key} className="px-4 py-3 border-b border-border bg-muted/20 border-l border-border whitespace-nowrap">
                      <div className="font-bold text-foreground text-sm">
                        {poTotalNum != null
                          ? `₹${poTotalNum.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                          : "-"}
                      </div>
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
