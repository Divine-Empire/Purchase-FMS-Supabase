"use client";

import React from "react";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2 } from "lucide-react";
import PaginatedTable from "@/components/paginated-table";
import { parseSheetDate, cn, formatDateTimeDash } from "@/lib/utils";

const formatDateDash = (dateStr: any) => formatDateTimeDash(dateStr);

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

interface NegotiationHistoryProps {
  completed: any[];
  columns: readonly { readonly key: string; readonly label: string }[];
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function NegotiationHistory({
  completed,
  columns,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: NegotiationHistoryProps) {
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
          {columns.map((col) => (
            <th
              key={col.key}
              className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap text-[11px] tracking-wider uppercase text-center"
            >
              {col.label}
            </th>
          ))}
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap text-[11px] tracking-wider uppercase text-left">Vendor</th>
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap text-[11px] tracking-wider uppercase text-center">Rate</th>
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap text-[11px] tracking-wider uppercase text-center">Approved By</th>
        </tr>
      )}
      renderRow={(record: any) => {
        const selectedName = record.data.selectedVendorName;
        let idx = 1;
        if (selectedName === record.data.vendor2Name) idx = 2;
        else if (selectedName === record.data.vendor3Name) idx = 3;

        const v = {
          name: record.data[`vendor${idx}Name`] || selectedName || "-",
          rate: record.data[`vendor${idx}Rate`],
          approvedBy: record.data.finalApprovedBy || "Auto-Approved",
        };

        return (
          <tr className="even:bg-muted/30 hover:bg-accent/30 transition-colors border-b border-border">
            {columns.map((col) => {
              const isDelay = col.key === "delay3";
              const delayVal = isDelay ? calculateDelay(record.data.planned3, record.data.actual3) : null;
              return (
                <td
                  key={col.key}
                  className={cn(
                    "border-b border-border px-4 py-2 text-center whitespace-nowrap",
                    col.key === "indentNumber" && "font-mono font-bold text-foreground",
                    isDelay && delayVal !== "0" && delayVal !== "-" && "text-amber-700 font-bold",
                    isDelay && delayVal === "0" && "text-emerald-700 font-semibold"
                  )}
                >
                  {isDelay
                    ? delayVal
                    : col.key === "planned3" || col.key === "actual3"
                      ? formatDateDash(record.data[col.key])
                      : String(record.data[col.key] ?? "-")}
                </td>
              );
            })}
            <td className="px-4 py-2 border-b border-border whitespace-nowrap">
              <div className="inline-flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                </span>
                <span className="font-semibold text-foreground">{v.name}</span>
              </div>
            </td>
            <td className="font-semibold text-foreground border-b border-border px-4 py-2 text-center whitespace-nowrap">
              {v.rate !== "" && v.rate !== null && v.rate !== undefined ? `₹${v.rate}` : "-"}
            </td>
            <td className="px-4 py-2 border-b border-border text-center whitespace-nowrap">
              <Badge variant="outline" className="bg-indigo-50 text-indigo-700 border-indigo-200 font-semibold">
                {v.approvedBy}
              </Badge>
            </td>
          </tr>
        );
      }}
    />
  );
}
