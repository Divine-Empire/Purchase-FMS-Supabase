"use client";

import React from "react";
import { Shield, ShieldCheck, FileText, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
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

interface Update3VendorsHistoryProps {
  completed: any[];
  columns: readonly { readonly key: string; readonly label: string }[];
  isAdmin?: boolean;
  onEdit?: (record: any) => void;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function Update3VendorsHistory({
  completed,
  columns,
  isAdmin,
  onEdit,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: Update3VendorsHistoryProps) {
  return (
    <PaginatedTable
      items={completed}
      getRowKey={(rec: any) => rec.id}
      recordLabel="indents"
      pageSizeOptions={[25, 50, 100]}
      fillHeight
      server={{ page, pageSize, totalCount, onPageChange, onPageSizeChange, loading }}
      renderHeader={() => (
        <tr className="hover:bg-transparent border-none bg-accent text-accent-foreground">
          {isAdmin && (
            <th className="sticky left-0 z-40 w-20 text-center font-bold bg-accent border-b border-border px-3 py-3 whitespace-nowrap uppercase text-[11px] tracking-wider">
              Edit
            </th>
          )}
          <th className="w-12 text-center font-bold bg-accent border-b border-border px-3 py-3 whitespace-nowrap uppercase text-[11px] tracking-wider">
            #
          </th>
          {columns.map((col) => (
            <th
              key={col.key}
              className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center"
            >
              {col.label}
            </th>
          ))}
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-left">Vendor</th>
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">Rate/Qty</th>
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">Payment Terms</th>
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">Exp. Delivery</th>
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">Warranty/Guarantee</th>
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">Attachment</th>
        </tr>
      )}
      renderRow={(record: any, recordIdx: number) => {
        const rowBg = recordIdx % 2 === 0 ? "bg-card" : "bg-muted/20";
        const vendors: any[] = [];
        for (let i = 1; i <= 3; i++) {
          const name = record.data[`vendor${i}Name`];
          if (name) {
            vendors.push({
              name,
              rate: record.data[`vendor${i}Rate`],
              terms: record.data[`vendor${i}Terms`],
              delivery: record.data[`vendor${i}DeliveryDate`],
              warrantyType: record.data[`vendor${i}WarrantyType`],
              warrantyFrom: record.data[`vendor${i}WarrantyFrom`],
              warrantyTo: record.data[`vendor${i}WarrantyTo`],
              attachment: record.data[`vendor${i}Attachment`],
            });
          }
        }

        if (vendors.length === 0) {
          vendors.push({ name: "-", rate: "", terms: "", delivery: "", warrantyType: "", attachment: "" });
        }

        const displayIndex = (page - 1) * pageSize + recordIdx + 1;

        return (
          <>
            {vendors.map((v, idx) => (
              <tr
                key={`${record.id}-v${idx + 1}`}
                className={cn(rowBg, "hover:bg-accent/30 transition-colors")}
              >
                {idx === 0 && (
                  <>
                    {isAdmin && (
                      <td rowSpan={vendors.length} className="sticky left-0 z-20 bg-card text-center border-b border-border px-3 py-2 align-middle">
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
                    <td rowSpan={vendors.length} className="text-center font-semibold text-muted-foreground border-b border-border px-3 py-2 align-middle">
                      {displayIndex}
                    </td>
                    {columns.map((col) => {
                      const isDelay = col.key === "delay2";
                      const delayVal = isDelay ? calculateDelay(record.data.planned2, record.data.actual2) : null;
                      const val = record.data[col.key];
                      return (
                        <td
                          key={col.key}
                          rowSpan={vendors.length}
                          className={cn(
                            "border-b border-border px-4 py-2 text-center align-middle whitespace-nowrap",
                            col.key === "indentNumber" && "font-mono font-bold text-foreground",
                            isDelay && delayVal !== "0" && delayVal !== "-" && "text-amber-700 font-bold",
                            isDelay && delayVal === "0" && "text-emerald-700 font-semibold"
                          )}
                        >
                          {col.key === "leadTime"
                            ? `${val || 0} days`
                            : isDelay
                              ? delayVal
                              : col.key === "planned2" || col.key === "actual2"
                                ? formatDateDash(val)
                                : col.key === "img"
                                  ? val ? (
                                      <a href={val} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline font-medium">
                                        View
                                      </a>
                                    ) : "-"
                                  : val !== "" && val !== null && val !== undefined ? String(val) : "-"}
                        </td>
                      );
                    })}
                  </>
                )}
                <td className="font-semibold text-foreground border-b border-border px-4 py-2 whitespace-nowrap">{v.name}</td>
                <td className="font-semibold text-foreground border-b border-border px-4 py-2 text-center whitespace-nowrap">
                  {v.rate !== "" && v.rate !== null && v.rate !== undefined ? `₹${parseFloat(v.rate).toFixed(2)}` : "-"}
                </td>
                <td className="text-muted-foreground border-b border-border px-4 py-2 text-center whitespace-nowrap">{v.terms || "-"}</td>
                <td className="text-muted-foreground border-b border-border px-4 py-2 text-center whitespace-nowrap">
                  {v.delivery ? formatDateDash(v.delivery) : "-"}
                </td>
                <td className="text-muted-foreground border-b border-border px-4 py-2 text-center">
                  {v.warrantyType ? (
                    <div className="inline-flex flex-col text-xs min-w-[110px]">
                      <div className="flex items-center justify-center gap-1">
                        {v.warrantyType === "warranty" ? (
                          <Shield className="w-3.5 h-3.5 text-indigo-600" />
                        ) : (
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                        )}
                        <span className="font-semibold capitalize text-foreground">{v.warrantyType}</span>
                      </div>
                      {v.warrantyFrom && v.warrantyTo && (
                        <span className="text-muted-foreground">
                          {formatDateDash(v.warrantyFrom)} – {formatDateDash(v.warrantyTo)}
                        </span>
                      )}
                    </div>
                  ) : "-"}
                </td>
                <td className="border-b border-border px-4 py-2 text-center whitespace-nowrap">
                  {v.attachment ? (
                    <a
                      href={v.attachment}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-primary text-xs font-semibold hover:underline"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>View</span>
                    </a>
                  ) : "-"}
                </td>
              </tr>
            ))}
          </>
        );
      }}
    />
  );
}
