"use client";

import React from "react";
import { FileText, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import PaginatedTable from "@/components/paginated-table";
import { parseSheetDate, cn, formatDateTimeDash } from "@/lib/utils";

const formatDateDash = (date: any) => formatDateTimeDash(date);

const formatDisplayDate = (d: any) => {
  if (!d || d === "" || d === "-") return "-";
  const date = new Date(d);
  if (isNaN(date.getTime())) return String(d);
  return date.toLocaleDateString("en-IN");
};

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

interface FollowUpVendorHistoryProps {
  history: any[];
  columns: readonly { readonly key: string; readonly label: string }[];
  isAdmin?: boolean;
  onEdit?: (row: any) => void;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function FollowUpVendorHistory({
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
}: FollowUpVendorHistoryProps) {
  return (
    <PaginatedTable
      items={history}
      getRowKey={(row: any) => row.id}
      recordLabel="lifts"
      pageSizeOptions={[25, 50, 100]}
      fillHeight
      server={{ page, pageSize, totalCount, onPageChange, onPageSizeChange, loading }}
      renderHeader={() => (
        <tr className="hover:bg-transparent border-none bg-accent text-accent-foreground">
          {isAdmin && (
            <th className="sticky left-0 z-40 bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">
              Edit
            </th>
          )}
          {visibleColumns.map((col) => (
            <th
              key={col.key}
              className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-left"
            >
              {col.label}
            </th>
          ))}
        </tr>
      )}
      renderRow={(row: any) => {
        const delayVal = calculateDelay(row.planned5, row.actual5);

        const renderCell = (key: string) => {
          switch (key) {
            case "planned5":
            case "actual5":
              return formatDateDash(row[key]);
            case "delay":
              return (
                <span
                  className={cn(
                    delayVal !== "0" && delayVal !== "-" && "text-amber-700 font-bold",
                    delayVal === "0" && "text-emerald-700 font-semibold"
                  )}
                >
                  {delayVal}
                </span>
              );
            case "nextFollowUpDate":
            case "dispatchDate":
            case "paymentDate":
              return formatDisplayDate(row[key]);
            case "freightAmount":
            case "advanceAmount":
              return row[key] !== null && row[key] !== "" && row[key] !== undefined
                ? `₹${row[key]}`
                : "-";
            case "poNumber":
              return <span className="font-mono">{row.poNumber || "-"}</span>;
            case "indentNumber":
              return <span className="font-medium font-mono">{row.indentNumber || "-"}</span>;
            case "biltyCopy":
              return row.biltyCopy ? (
                <a
                  href={row.biltyCopy}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-green-600 hover:underline text-xs"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>View Bilty</span>
                </a>
              ) : (
                "-"
              );
            default: {
              const val = row[key];
              return val !== "" && val !== null && val !== undefined ? val : "-";
            }
          }
        };

        return (
          <tr className="even:bg-muted/30 hover:bg-accent/30 transition-colors border-b border-border">
            {isAdmin && (
              <td className="sticky left-0 z-20 bg-card border-b border-border px-3 py-2 text-center">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onEdit?.(row)}
                  className="h-7 px-2.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border-indigo-200 cursor-pointer"
                >
                  <Pencil className="w-3 h-3 mr-1" /> Edit
                </Button>
              </td>
            )}
            {visibleColumns.map((col) => (
              <td key={col.key} className="border-b border-border px-4 py-2 text-foreground whitespace-nowrap">
                {renderCell(col.key)}
              </td>
            ))}
          </tr>
        );
      }}
    />
  );
}
