"use client";

import React from "react";
import { FileText, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import PaginatedTable from "@/components/paginated-table";
import { parseSheetDate, cn, formatDateTimeDash } from "@/lib/utils";

const formatDateDash = (date: any) => formatDateTimeDash(date);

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

interface MaterialReceivedHistoryProps {
  completed: any[];
  columns: readonly { readonly key: string; readonly label: string }[];
  isAdmin?: boolean;
  onEdit?: (record: any) => void;
  selectedHistoryIds?: string[];
  onToggleHistory?: (record: any) => void;
  onToggleAllHistory?: () => void;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function MaterialReceivedHistory({
  completed,
  columns,
  isAdmin,
  onEdit,
  selectedHistoryIds = [],
  onToggleHistory,
  onToggleAllHistory,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: MaterialReceivedHistoryProps) {
  const selectedSet = new Set(selectedHistoryIds);
  const allPageSelected = completed.length > 0 && completed.every((r) => selectedSet.has(r.id));
  const somePageSelected = !allPageSelected && completed.some((r) => selectedSet.has(r.id));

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
          {isAdmin && onToggleAllHistory && (
            <th className="sticky left-0 z-40 bg-accent w-[46px] border-b border-border px-3 py-3 text-center">
              <Checkbox
                checked={allPageSelected ? true : somePageSelected ? "indeterminate" : false}
                onCheckedChange={onToggleAllHistory}
                aria-label="Select all records on this page"
              />
            </th>
          )}
          {isAdmin && (
            <th className="sticky left-[46px] z-40 bg-accent border-b border-border text-center px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider shadow-[2px_0_5px_-2px_rgba(0,0,0,0.08)]">
              Edit
            </th>
          )}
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
      renderRow={(record: any) => {
        const historyData = record.data;
        const isSelected = selectedSet.has(record.id);

        return (
          <tr
            className={cn(
              "even:bg-muted/30 hover:bg-accent/30 transition-colors border-b border-border",
              isSelected && "bg-indigo-50/40"
            )}
          >
            {isAdmin && onToggleHistory && (
              <td
                className={cn(
                  "sticky left-0 z-20 border-b border-border px-3 py-2 text-center",
                  isSelected ? "bg-indigo-50/60" : "bg-card"
                )}
              >
                <Checkbox checked={isSelected} onCheckedChange={() => onToggleHistory(record)} />
              </td>
            )}
            {isAdmin && (
              <td
                className={cn(
                  "sticky left-[46px] z-20 border-b border-border px-3 py-2 text-center shadow-[2px_0_5px_-2px_rgba(0,0,0,0.08)]",
                  isSelected ? "bg-indigo-50/60" : "bg-card"
                )}
              >
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onEdit?.(record)}
                  className="h-7 px-2.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border-indigo-200 cursor-pointer"
                >
                  <Pencil className="w-3 h-3 mr-1" /> Edit
                </Button>
              </td>
            )}
            {columns.map((col) => {
              const val = historyData[col.key];

              if (col.key === "delay6" || col.key === "delay") {
                const delayVal = calculateDelay(historyData.planned6, historyData.actual6);
                return (
                  <td
                    key={col.key}
                    className={cn(
                      "border-b border-border px-4 py-2 text-center font-medium whitespace-nowrap",
                      delayVal !== "0" && delayVal !== "-" && "text-amber-700 font-bold",
                      delayVal === "0" && "text-emerald-700 font-semibold"
                    )}
                  >
                    {delayVal}
                  </td>
                );
              }

              if (["dispatchDate", "paymentDate", "nextFollowUpDate", "invoiceDate", "actual6", "planned6"].includes(col.key)) {
                return (
                  <td key={col.key} className="border-b border-border px-4 py-2 text-center text-foreground whitespace-nowrap">
                    {formatDateDash(val)}
                  </td>
                );
              }

              if (col.key === "biltyCopy" || col.key === "poCopy" || col.key === "receivedItemImage" || col.key === "billAttachment" || col.key === "damageImage") {
                let fileUrl = typeof val === "string" && val ? val : undefined;
                if (fileUrl && fileUrl.includes("drive.google.com/uc")) {
                  const m = fileUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);
                  if (m?.[1]) fileUrl = `https://drive.google.com/file/d/${m[1]}/view`;
                }
                const label = col.key === "biltyCopy" ? "View Bilty" : col.key === "poCopy" ? "View PO" : `View ${col.label}`;
                return (
                  <td key={col.key} className="border-b border-border px-4 py-2 text-center whitespace-nowrap">
                    {fileUrl ? (
                      <a
                        href={fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(
                          "inline-flex items-center gap-1 text-xs hover:underline",
                          col.key === "biltyCopy" ? "text-green-600" : "text-primary"
                        )}
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </a>
                    ) : "-"}
                  </td>
                );
              }

              if (["freightAmount", "advanceAmount", "paymentAmountHydra", "paymentAmountLabour", "paymentAmountHamali", "extraFreight"].includes(col.key)) {
                return (
                  <td key={col.key} className="border-b border-border px-4 py-2 text-center text-foreground whitespace-nowrap">
                    {val !== "" && val !== null && val !== undefined ? `₹${val}` : "-"}
                  </td>
                );
              }

              return (
                <td
                  key={col.key}
                  className={cn(
                    "border-b border-border px-4 py-2 text-center text-foreground whitespace-nowrap",
                    (col.key === "indentNumber" || col.key === "poNumber" || col.key === "liftNo") && "font-mono"
                  )}
                >
                  {val !== "" && val !== null && val !== undefined ? String(val) : "-"}
                </td>
              );
            })}
          </tr>
        );
      }}
    />
  );
}
