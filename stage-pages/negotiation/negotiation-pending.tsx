"use client";

import React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Shield, ShieldCheck, FileText } from "lucide-react";
import PaginatedTable from "@/components/paginated-table";
import { cn, formatDateTimeDash } from "@/lib/utils";

const formatDateDash = (dateStr: any) => formatDateTimeDash(dateStr);

interface NegotiationPendingProps {
  pending: any[];
  selectedIndents: string[];
  toggleIndentSelection: (record: any) => void;
  toggleSelectAll: () => void;
  columns: readonly { readonly key: string; readonly label: string }[];
  handleOpenForm: (record: any) => void;
  getVendors: (record: any) => any[];
  paymentTerms: { value: string; label: string }[];
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function NegotiationPending({
  pending,
  selectedIndents,
  toggleIndentSelection,
  toggleSelectAll,
  columns,
  handleOpenForm,
  getVendors,
  paymentTerms,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: NegotiationPendingProps) {
  const selectedSet = new Set(selectedIndents);
  const allPageSelected = pending.length > 0 && pending.every((r) => selectedSet.has(r.id));
  const somePageSelected = !allPageSelected && pending.some((r) => selectedSet.has(r.id));

  return (
    <PaginatedTable
      items={pending}
      getRowKey={(rec: any) => rec.id}
      recordLabel="indents"
      pageSizeOptions={[25, 50, 100]}
      fillHeight
      server={{ page, pageSize, totalCount, onPageChange, onPageSizeChange, loading }}
      renderHeader={() => (
        <tr className="hover:bg-transparent border-none bg-accent text-accent-foreground">
          <th className="w-[46px] sticky left-0 z-40 bg-accent border-b border-border px-3 py-3 text-center">
            <Checkbox
              checked={allPageSelected ? true : somePageSelected ? "indeterminate" : false}
              onCheckedChange={toggleSelectAll}
              aria-label="Select all indents on this page"
            />
          </th>
          <th className="sticky left-[46px] z-40 bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap text-[11px] tracking-wider uppercase text-center shadow-[2px_0_5px_-2px_rgba(0,0,0,0.08)]">
            Actions
          </th>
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
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap text-[11px] tracking-wider uppercase text-center">Terms</th>
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap text-[11px] tracking-wider uppercase text-center">Exp. Delivery</th>
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap text-[11px] tracking-wider uppercase text-center">Warranty</th>
          <th className="bg-accent border-b border-border px-4 py-3 font-bold whitespace-nowrap text-[11px] tracking-wider uppercase text-center">Attachment</th>
        </tr>
      )}
      renderRow={(record: any, recordIdx: number) => {
        const vendors = getVendors(record);
        const isSelected = selectedSet.has(record.id);
        const displayVendors = vendors.length > 0 ? vendors : [null];
        const vCount = displayVendors.length;
        const rowBg = isSelected
          ? "bg-indigo-50/40"
          : recordIdx % 2 === 0
            ? "bg-card"
            : "bg-muted/20";

        return (
          <>
            {displayVendors.map((v, idx) => (
              <tr
                key={`${record.id}-v${idx + 1}`}
                className={cn(rowBg, "hover:bg-accent/30 transition-colors")}
              >
                {idx === 0 && (
                  <>
                    <td
                      rowSpan={vCount}
                      className={cn(
                        "sticky left-0 z-20 px-3 py-2 border-b border-border text-center align-middle",
                        isSelected ? "bg-indigo-50/60" : "bg-card"
                      )}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Checkbox checked={isSelected} onCheckedChange={() => toggleIndentSelection(record)} />
                    </td>
                    <td
                      rowSpan={vCount}
                      className={cn(
                        "sticky left-[46px] z-20 px-3 py-2 border-b border-border text-center align-middle shadow-[2px_0_5px_-2px_rgba(0,0,0,0.08)]",
                        isSelected ? "bg-indigo-50/60" : "bg-card"
                      )}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleOpenForm(record)}
                        className="h-7 text-xs font-semibold px-2.5 border-indigo-200 text-indigo-700 bg-card hover:bg-indigo-50"
                      >
                        Negotiate
                      </Button>
                    </td>
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        rowSpan={vCount}
                        className={cn(
                          "border-b border-border px-4 py-2 text-center align-middle whitespace-nowrap",
                          col.key === "indentNumber" && "font-mono font-bold text-foreground"
                        )}
                      >
                        {col.key === "planned3" || col.key === "actual3"
                          ? formatDateDash(record.data[col.key])
                          : String(record.data[col.key] ?? "-")}
                      </td>
                    ))}
                  </>
                )}
                <td className="font-semibold text-foreground border-b border-border px-4 py-2 whitespace-nowrap">{v?.name || "-"}</td>
                <td className="font-semibold text-foreground border-b border-border px-4 py-2 text-center whitespace-nowrap">
                  {v?.rate !== "" && v?.rate !== null && v?.rate !== undefined ? `₹${v.rate}` : "-"}
                </td>
                <td className="text-muted-foreground border-b border-border px-4 py-2 text-center whitespace-nowrap">
                  {v ? (paymentTerms.find((t) => t.value === v.terms)?.label || v.terms || "-") : "-"}
                </td>
                <td className="text-muted-foreground border-b border-border px-4 py-2 text-center whitespace-nowrap">
                  {v?.delivery ? formatDateDash(v.delivery) : "-"}
                </td>
                <td className="px-4 py-2 border-b border-border text-center">
                  {v?.warrantyType ? (
                    <div className="inline-flex items-center gap-1.5 text-xs bg-indigo-50/60 px-2.5 py-0.5 rounded-full border border-indigo-100 font-semibold">
                      {v.warrantyType === "warranty" ? (
                        <Shield className="w-3.5 h-3.5 text-indigo-600" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                      )}
                      <span className="capitalize">{v.warrantyType}</span>
                    </div>
                  ) : "-"}
                </td>
                <td className="px-4 py-2 border-b border-border text-center whitespace-nowrap">
                  {v?.attachment ? (
                    <a
                      href={typeof v.attachment === "string" ? v.attachment : undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-primary hover:underline text-xs font-semibold"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>View File</span>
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
