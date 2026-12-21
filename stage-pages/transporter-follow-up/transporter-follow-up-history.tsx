"use client";

import React from "react";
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

interface TransporterFollowUpHistoryProps {
  completed: any[];
  columns: readonly { readonly key: string; readonly label: string }[];
  safeValue: (val: any) => string;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function TransporterFollowUpHistory({
  completed,
  columns,
  safeValue,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: TransporterFollowUpHistoryProps) {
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
              className="bg-accent border-b border-border px-4 py-3 text-center font-bold uppercase text-[11px] tracking-wider whitespace-nowrap"
            >
              {c.label}
            </th>
          ))}
        </tr>
      )}
      renderRow={(rec: any) => (
        <tr className="even:bg-muted/30 hover:bg-accent/30 transition-colors border-b border-border">
          {columns.map((c) => {
            const val = rec.data[c.key];
            if (c.key === "delay") {
              const delayVal = calculateDelay(rec.data.plannedDate, rec.data.actualDate);
              return (
                <td
                  key={c.key}
                  className={cn(
                    "text-center border-b border-border px-4 py-2 font-medium whitespace-nowrap",
                    delayVal !== "0" && delayVal !== "-" && "text-amber-700 font-bold",
                    delayVal === "0" && "text-emerald-700 font-semibold"
                  )}
                >
                  {delayVal}
                </td>
              );
            }
            if (c.key === "lrCopy") {
              return (
                <td key={c.key} className="text-center border-b border-border px-4 py-2 whitespace-nowrap">
                  {val && String(val).trim() !== "" ? (
                    <a href={val} target="_blank" rel="noreferrer" className="text-primary hover:underline font-medium">
                      View
                    </a>
                  ) : (
                    "-"
                  )}
                </td>
              );
            }
            if (["plannedDate", "actualDate", "expectedDeliveryDate", "lastFollowUpDate", "nextFollowUpDate"].includes(c.key)) {
              return (
                <td key={c.key} className="text-center border-b border-border px-4 py-2 text-foreground whitespace-nowrap">
                  {formatDateDash(val)}
                </td>
              );
            }
            return (
              <td
                key={c.key}
                className={cn(
                  "text-center border-b border-border px-4 py-2 text-foreground whitespace-nowrap",
                  (c.key === "indentNumber" || c.key === "poNumber" || c.key === "liftNo") && "font-mono"
                )}
              >
                {safeValue(val)}
              </td>
            );
          })}
        </tr>
      )}
    />
  );
}
