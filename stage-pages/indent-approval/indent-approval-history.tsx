"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import { Pencil } from "lucide-react";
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

interface IndentApprovalHistoryProps {
  history: any[];
  columns: readonly { readonly key: string; readonly label: string; readonly icon: any }[];
  isAdmin?: boolean;
  onEdit?: (record: any) => void;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

// Status filter now lives in indent-approval.tsx's shared Filters dialog (see
// sql-queries/STAGE_UI_PERFORMANCE_PATTERN.md section 1) — this component just renders the
// server-paginated table; PaginatedTable's own footer already shows the "Showing X-Y of Z"
// count, so the old standalone status bar here (with its own record count) is gone.
export default function IndentApprovalHistory({
  history,
  columns: visibleColumns,
  isAdmin,
  onEdit,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: IndentApprovalHistoryProps) {
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <PaginatedTable
        items={history}
        getRowKey={(rec: any) => rec.id}
        recordLabel="records"
        pageSizeOptions={[25, 50, 100]}
        fillHeight
        server={{ page, pageSize, totalCount, onPageChange, onPageSizeChange, loading }}
        renderHeader={() => (
          <tr className="hover:bg-transparent border-none bg-accent text-accent-foreground">
            {isAdmin && (
              <th className="text-center font-bold bg-accent border-b border-border px-4 py-3 whitespace-nowrap uppercase text-[11px] tracking-wider">Actions</th>
            )}
            <th className="w-12 text-center font-bold bg-accent border-b border-border px-4 py-3 whitespace-nowrap uppercase text-[11px] tracking-wider">#</th>
            {visibleColumns.map((col) => (
              <th key={col.key} className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider">
                <div className="flex items-center gap-2">
                  {col.icon && <col.icon className="w-4 h-4 opacity-70" />}
                  {col.label}
                </div>
              </th>
            ))}
          </tr>
        )}
        renderRow={(record: any, index: number) => (
          <tr className="odd:bg-white even:bg-indigo-50/10 hover:bg-indigo-50/30 transition-colors border-b border-indigo-50/80 last:border-0">
            {isAdmin && (
              <td className="text-center border-b border-indigo-50/80 px-4 py-3">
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
            <td className="text-center font-bold text-indigo-950 text-sm border-b border-indigo-50/80 px-4 py-3">
              {(page - 1) * pageSize + index + 1}
            </td>
            {visibleColumns.map((col) => {
              const isDelay = col.key === "delay";
              const delayVal = isDelay ? calculateDelay(record.data.plannedDate, record.data.actualDate) : null;
              return (
                <td key={col.key} className={cn(
                  "text-sm font-medium border-b border-indigo-50/80 px-4 py-3",
                  col.key === "indentNumber" && "font-bold text-indigo-950",
                  col.key === "status" && record.data[col.key]?.toLowerCase() === "approved" && "text-emerald-700 font-extrabold uppercase text-xs tracking-wider",
                  col.key === "status" && record.data[col.key]?.toLowerCase() === "rejected" && "text-rose-700 font-extrabold uppercase text-xs tracking-wider",
                  col.key === "delay" && delayVal !== "0" && delayVal !== "-" && "text-amber-700 font-bold",
                  col.key === "delay" && delayVal === "0" && "text-emerald-700 font-semibold",
                  col.key !== "status" && col.key !== "indentNumber" && col.key !== "delay" && "text-slate-600"
                )}>
                  {col.key === "leadTime"
                    ? `${record.data[col.key] || 0} days`
                    : col.key === "delay"
                      ? delayVal
                      : (col.key === "plannedDate" || col.key === "actualDate")
                        ? formatDateDash(record.data[col.key])
                        : record.data[col.key] || "-"}
                </td>
              );
            })}
          </tr>
        )}
      />
    </div>
  );
}
