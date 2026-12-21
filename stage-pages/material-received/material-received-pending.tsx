"use client";

import React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { FileText } from "lucide-react";
import PaginatedTable from "@/components/paginated-table";
import { cn, formatDateTimeDash } from "@/lib/utils";

const formatDateDash = (date: any) => formatDateTimeDash(date);

interface MaterialReceivedPendingProps {
  pending: any[];
  selectedRecordIds: string[];
  onToggleRecord: (record: any) => void;
  onToggleAll: () => void;
  openModal: (record: any) => void;
  columns: readonly { readonly key: string; readonly label: string }[];
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function MaterialReceivedPending({
  pending,
  selectedRecordIds,
  onToggleRecord,
  onToggleAll,
  openModal,
  columns,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: MaterialReceivedPendingProps) {
  const selectedSet = new Set(selectedRecordIds);
  const allPageSelected = pending.length > 0 && pending.every((r) => selectedSet.has(r.id));
  const somePageSelected = !allPageSelected && pending.some((r) => selectedSet.has(r.id));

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
          <th className="sticky left-0 z-40 bg-accent w-[46px] border-b border-border px-3 py-3 text-center">
            <Checkbox
              checked={allPageSelected ? true : somePageSelected ? "indeterminate" : false}
              onCheckedChange={onToggleAll}
              aria-label="Select all records on this page"
            />
          </th>
          <th className="sticky left-[46px] z-40 bg-accent w-[140px] border-b border-border px-3 py-3 text-center whitespace-nowrap font-bold uppercase text-[11px] tracking-wider shadow-[2px_0_5px_-2px_rgba(0,0,0,0.08)]">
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
      renderRow={(rec: any) => {
        const isSelected = selectedSet.has(rec.id);
        return (
          <tr
            className={cn(
              "even:bg-muted/30 hover:bg-accent/30 transition-colors border-b border-border",
              isSelected && "bg-indigo-50/40"
            )}
          >
            <td
              className={cn(
                "sticky left-0 z-20 border-b border-border px-3 py-2 text-center",
                isSelected ? "bg-indigo-50/60" : "bg-card"
              )}
            >
              <Checkbox checked={isSelected} onCheckedChange={() => onToggleRecord(rec)} />
            </td>
            <td
              className={cn(
                "sticky left-[46px] z-20 border-b border-border px-3 py-2 text-center shadow-[2px_0_5px_-2px_rgba(0,0,0,0.08)]",
                isSelected ? "bg-indigo-50/60" : "bg-card"
              )}
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => openModal(rec)}
                className="h-7 px-2.5 text-xs font-semibold border-indigo-200 text-indigo-700 bg-card hover:bg-indigo-50"
              >
                Record Receipt
              </Button>
            </td>

            {columns.map((col) => {
              const val = rec.data[col.key];

              if (col.key === "biltyCopy") {
                let biltyUrl = rec.data.biltyCopy;
                if (biltyUrl && biltyUrl.includes("drive.google.com/uc")) {
                  const m = biltyUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);
                  if (m?.[1]) biltyUrl = `https://drive.google.com/file/d/${m[1]}/view`;
                }
                return (
                  <td key={col.key} className="border-b border-border px-4 py-2 text-center whitespace-nowrap">
                    {biltyUrl ? (
                      <a href={biltyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-green-600 hover:underline">
                        <FileText className="w-3.5 h-3.5" />
                        View Bilty
                      </a>
                    ) : "-"}
                  </td>
                );
              }

              if (col.key === "poCopy") {
                let poUrl = rec.data.poCopy;
                if (poUrl && poUrl.includes("drive.google.com/uc")) {
                  const m = poUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);
                  if (m?.[1]) poUrl = `https://drive.google.com/file/d/${m[1]}/view`;
                }
                return (
                  <td key={col.key} className="border-b border-border px-4 py-2 text-center whitespace-nowrap">
                    {poUrl ? (
                      <a href={poUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                        <FileText className="w-3.5 h-3.5" />
                        View PO
                      </a>
                    ) : "-"}
                  </td>
                );
              }

              if (["nextFollowUpDate", "dispatchDate", "paymentDate", "planned6"].includes(col.key)) {
                return (
                  <td key={col.key} className="border-b border-border px-4 py-2 text-center text-foreground whitespace-nowrap">
                    {val ? formatDateDash(val) : "-"}
                  </td>
                );
              }

              if (col.key === "freightAmount" || col.key === "advanceAmount") {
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
                  {val !== "" && val !== null && val !== undefined ? val : "-"}
                </td>
              );
            })}
          </tr>
        );
      }}
    />
  );
}
