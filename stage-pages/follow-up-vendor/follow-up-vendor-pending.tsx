"use client";

import React, { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Shield,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";
import PaginatedTable from "@/components/paginated-table";
import { cn, formatDateTimeDash } from "@/lib/utils";

const formatDateDash = (date: any) => formatDateTimeDash(date);

export interface FollowUpPoGroup {
  poKey: string;
  poNumber: string;
  vendorName: string;
  indentCount: number;
  totalApprovedQty: number;
  totalLiftedQty: number;
  totalPendingQty: number;
  basicValueSum: number;
  totalWithTaxSum: number;
  poCopy: string;
  plannedDate: string | null;
  estimatedDate: string | null;
  hasMultiVendor: boolean;
  items: any[];
}

interface FollowUpVendorPendingProps {
  poGroups: FollowUpPoGroup[];
  selectedRecordIds: string[];
  toggleSelect: (record: any) => void;
  togglePoSelect: (group: FollowUpPoGroup) => void;
  selectAllPage: () => void;
  columns: readonly { readonly key: string; readonly label: string }[];
  handleProcessOption: (record: any, mode: "follow-up" | "lift-material") => void;
  handleProcessPo: (group: FollowUpPoGroup, mode: "follow-up" | "lift-material") => void;
  getVendorData: (record: any) => any;
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

const fmtNum = (n: number) =>
  Number.isFinite(n) ? n.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "0";

export default function FollowUpVendorPending({
  poGroups,
  selectedRecordIds,
  toggleSelect,
  togglePoSelect,
  selectAllPage,
  columns: visibleColumns,
  handleProcessOption,
  handleProcessPo,
  getVendorData,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: FollowUpVendorPendingProps) {
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());

  const toggleExpand = (poKey: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(poKey)) next.delete(poKey);
      else next.add(poKey);
      return next;
    });
  };

  const selectedSet = new Set(selectedRecordIds);
  const allPageItems = poGroups.flatMap((g) => g.items);
  const allPageSelected =
    allPageItems.length > 0 && allPageItems.every((r) => selectedSet.has(r.id));
  const somePageSelected =
    !allPageSelected && allPageItems.some((r) => selectedSet.has(r.id));

  const renderIndentCell = (record: any, colKey: string) => {
    const v = getVendorData(record);
    switch (colKey) {
      case "planned5":
      case "estimatedDate":
        return formatDateDash(record.data[colKey]);
      case "vendor":
        return <span className="font-medium">{v.name}</span>;
      case "rate":
        return v.rate !== "" && v.rate !== null && v.rate !== undefined ? `₹${v.rate}` : "-";
      case "terms":
        return v.terms || "-";
      case "delivery":
        return v.delivery ? new Date(v.delivery).toLocaleDateString("en-IN") : "-";
      case "warranty":
        return v.warrantyType ? (
          <div className="inline-flex items-center gap-1 text-xs">
            {v.warrantyType === "warranty" ? (
              <Shield className="w-3.5 h-3.5 text-blue-600" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-green-600" />
            )}
            <span className="capitalize">{v.warrantyType}</span>
          </div>
        ) : (
          "-"
        );
      case "warrantyAttach":
        return v.attachment ? (
          <a
            href={typeof v.attachment === "string" ? v.attachment : undefined}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-blue-600 hover:underline text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>View</span>
          </a>
        ) : (
          "-"
        );
      case "approvedBy":
        return v.approvedBy;
      case "poNumber":
        return <span className="font-mono">{v.poNumber}</span>;
      case "basicValue":
        return v.basicValue !== "" && v.basicValue !== null ? `₹${fmtNum(Number(v.basicValue))}` : "-";
      case "totalWithTax":
        return v.totalWithTax !== "" && v.totalWithTax !== null ? `₹${fmtNum(Number(v.totalWithTax))}` : "-";
      case "poCopy":
        return v.poCopy ? (
          <a
            href={typeof v.poCopy === "string" ? v.poCopy : undefined}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-green-600 hover:underline text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>View PO</span>
          </a>
        ) : (
          "-"
        );
      default: {
        const val = record.data[colKey];
        return val !== "" && val !== null && val !== undefined ? val : "-";
      }
    }
  };

  return (
    <PaginatedTable
      items={poGroups}
      getRowKey={(g) => g.poKey}
      recordLabel="POs"
      pageSizeOptions={[25, 50, 100]}
      fillHeight
      server={{ page, pageSize, totalCount, onPageChange, onPageSizeChange, loading }}
      renderHeader={() => (
        <tr className="hover:bg-transparent border-none bg-accent text-accent-foreground">
          <th className="w-11 sticky left-0 z-40 bg-accent border-b border-border px-3 py-3 text-center">
            <Checkbox
              checked={allPageSelected ? true : somePageSelected ? "indeterminate" : false}
              onCheckedChange={selectAllPage}
              aria-label="Select all POs on this page"
            />
          </th>
          <th className="w-10 bg-accent border-b border-border px-2 py-3" aria-label="Expand" />
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">
            Actions
          </th>
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-left">
            PO Number
          </th>
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-left">
            Vendor
          </th>
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">
            Indents
          </th>
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">
            Planned
          </th>
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">
            Est. Date
          </th>
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">
            Approved Qty
          </th>
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">
            Dispatched
          </th>
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">
            Pending Qty
          </th>
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-right">
            Basic Value
          </th>
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-right">
            Total w/Tax
          </th>
          <th className="bg-accent border-b border-border px-3 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider text-center">
            PO Copy
          </th>
        </tr>
      )}
      renderRow={(group) => {
        const isExpanded = expandedKeys.has(group.poKey);
        const groupSelectedCount = group.items.filter((r) => selectedSet.has(r.id)).length;
        const allGroupSelected = group.items.length > 0 && groupSelectedCount === group.items.length;
        const someGroupSelected = groupSelectedCount > 0 && !allGroupSelected;

        return (
          <>
            <tr
              className={cn(
                "cursor-pointer transition-colors border-b border-border",
                allGroupSelected || someGroupSelected
                  ? "bg-indigo-50/40 hover:bg-indigo-50/60"
                  : isExpanded
                    ? "bg-muted/40 hover:bg-accent/40"
                    : "even:bg-muted/20 hover:bg-accent/30"
              )}
              onClick={() => toggleExpand(group.poKey)}
            >
              <td
                className="w-11 sticky left-0 z-20 bg-card px-3 py-2.5 text-center border-b border-border"
                onClick={(e) => e.stopPropagation()}
              >
                <Checkbox
                  checked={allGroupSelected ? true : someGroupSelected ? "indeterminate" : false}
                  onCheckedChange={() => togglePoSelect(group)}
                  aria-label={`Select PO ${group.poNumber || "Unassigned"}`}
                />
              </td>
              <td className="w-10 px-2 py-2.5 text-center border-b border-border text-muted-foreground">
                {isExpanded ? <ChevronDown className="w-4 h-4 mx-auto" /> : <ChevronRight className="w-4 h-4 mx-auto" />}
              </td>
              <td className="px-3 py-2.5 text-center border-b border-border whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs font-semibold px-2.5 border-indigo-200 text-indigo-700 bg-card hover:bg-indigo-50"
                    >
                      Process
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="bg-card border shadow-md">
                    <DropdownMenuItem
                      onClick={() => handleProcessPo(group, "follow-up")}
                      className="cursor-pointer text-sm"
                    >
                      Follow-Up ({group.indentCount})
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => handleProcessPo(group, "lift-material")}
                      className="cursor-pointer text-sm"
                    >
                      Material Lifting ({group.indentCount})
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </td>
              <td className="px-3 py-2.5 border-b border-border font-mono font-bold text-foreground whitespace-nowrap">
                {group.poNumber || "-"}
              </td>
              <td className="px-3 py-2.5 border-b border-border text-foreground whitespace-nowrap">
                <span className="inline-flex items-center gap-1.5">
                  <span className="font-medium">{group.vendorName}</span>
                  {group.hasMultiVendor && (
                    <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 text-[10px] px-1.5 py-0 gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      Multi-vendor
                    </Badge>
                  )}
                </span>
              </td>
              <td className="px-3 py-2.5 border-b border-border text-center whitespace-nowrap">
                <Badge variant="secondary" className="font-semibold text-xs">
                  {group.indentCount} indent{group.indentCount > 1 ? "s" : ""}
                </Badge>
              </td>
              <td className="px-3 py-2.5 border-b border-border text-center text-muted-foreground whitespace-nowrap">
                {formatDateDash(group.plannedDate)}
              </td>
              <td className="px-3 py-2.5 border-b border-border text-center text-muted-foreground whitespace-nowrap">
                {formatDateDash(group.estimatedDate)}
              </td>
              <td className="px-3 py-2.5 border-b border-border text-center whitespace-nowrap">
                {fmtNum(group.totalApprovedQty)}
              </td>
              <td className="px-3 py-2.5 border-b border-border text-center whitespace-nowrap">
                {fmtNum(group.totalLiftedQty)}
              </td>
              <td className="px-3 py-2.5 border-b border-border text-center font-semibold text-foreground whitespace-nowrap">
                {fmtNum(group.totalPendingQty)}
              </td>
              <td className="px-3 py-2.5 border-b border-border text-right font-mono whitespace-nowrap">
                ₹{fmtNum(group.basicValueSum)}
              </td>
              <td className="px-3 py-2.5 border-b border-border text-right font-mono font-semibold whitespace-nowrap">
                ₹{fmtNum(group.totalWithTaxSum)}
              </td>
              <td className="px-3 py-2.5 border-b border-border text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                {group.poCopy ? (
                  <a
                    href={group.poCopy}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-green-600 hover:underline text-xs font-medium"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    View PO
                  </a>
                ) : (
                  "-"
                )}
              </td>
            </tr>

            {isExpanded && (
              <tr className="bg-muted/20">
                <td colSpan={14} className="p-0 border-b border-border">
                  <div className="pl-10 pr-3 py-2 overflow-x-auto">
                    <table className="w-full text-xs border border-border rounded-md bg-card overflow-hidden">
                      <thead>
                        <tr className="bg-muted/60 text-muted-foreground border-b border-border">
                          <th className="w-10 px-2.5 py-2 text-center border-b border-border" />
                          <th className="px-2.5 py-2 text-center font-semibold uppercase tracking-wider border-b border-border whitespace-nowrap">
                            Actions
                          </th>
                          {visibleColumns.map((col) => (
                            <th
                              key={col.key}
                              className={cn(
                                "px-2.5 py-2 font-semibold uppercase tracking-wider border-b border-border whitespace-nowrap text-left",
                                (col.key === "totalLifted" || col.key === "pendingLifted" || col.key === "quantity") && "text-center"
                              )}
                            >
                              {col.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {group.items.map((record) => {
                          const isSelected = selectedSet.has(record.id);
                          return (
                            <tr
                              key={record.id}
                              className={cn(
                                "border-b border-border last:border-0 transition-colors cursor-pointer",
                                isSelected ? "bg-indigo-50/50" : "hover:bg-accent/20"
                              )}
                              onClick={() => toggleSelect(record)}
                            >
                              <td className="px-2.5 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                                <Checkbox
                                  checked={isSelected}
                                  onCheckedChange={() => toggleSelect(record)}
                                  aria-label={`Select indent ${record.data.indentNumber}`}
                                />
                              </td>
                              <td className="px-2.5 py-2 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-6 text-[11px] font-semibold px-2 border-indigo-200 text-indigo-700 bg-card hover:bg-indigo-50"
                                    >
                                      Process
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="start" className="bg-card border shadow-md">
                                    <DropdownMenuItem
                                      onClick={() => handleProcessOption(record, "follow-up")}
                                      className="cursor-pointer text-xs"
                                    >
                                      Follow-Up
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      onClick={() => handleProcessOption(record, "lift-material")}
                                      className="cursor-pointer text-xs"
                                    >
                                      Material Lifting
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </td>
                              {visibleColumns.map((col) => (
                                <td
                                  key={col.key}
                                  className={cn(
                                    "px-2.5 py-2 whitespace-nowrap text-foreground",
                                    col.key === "indentNumber" && "font-mono font-bold",
                                    (col.key === "totalLifted" || col.key === "pendingLifted" || col.key === "quantity") && "text-center"
                                  )}
                                >
                                  {renderIndentCell(record, col.key)}
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </td>
              </tr>
            )}
          </>
        );
      }}
    />
  );
}
