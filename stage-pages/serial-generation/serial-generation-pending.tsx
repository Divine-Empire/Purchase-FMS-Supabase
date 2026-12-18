"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import PaginatedTable from "@/components/paginated-table";

interface SerialGenerationPendingProps {
  pendingGroups: any[];
  selectedPendingIds: Set<string>;
  expandedInvoices: Record<string, boolean>;
  toggleInvoiceExpanded: (invoiceNo: string) => void;
  handleCheckboxChange: (rec: any, checked: boolean) => void;
  openForm: (records: any[]) => void;
  PENDING_COLUMNS: readonly { readonly key: string; readonly label: string }[];
  renderCell: (data: any, key: string) => React.ReactNode;
  formatDateDash: (date: any) => string;
  fillHeight?: boolean;
  server?: any;
}

export default function SerialGenerationPending({
  pendingGroups,
  selectedPendingIds,
  expandedInvoices,
  toggleInvoiceExpanded,
  handleCheckboxChange,
  openForm,
  PENDING_COLUMNS,
  renderCell,
  formatDateDash,
  fillHeight,
  server,
}: SerialGenerationPendingProps) {
  return (
    <PaginatedTable
      items={pendingGroups}
      getRowKey={(group) => group.invoiceNo}
      recordLabel="records"
      fillHeight={fillHeight}
      server={server}
      pageSizeOptions={[25, 50, 100]}
      renderHeader={() => (
        <tr className="hover:bg-transparent border-none bg-accent text-accent-foreground">
          <th className="sticky left-0 z-40 bg-accent w-[170px] border-b border-border text-center whitespace-nowrap px-4 py-3 font-bold uppercase text-[11px] tracking-wider">
            Actions
          </th>
          {PENDING_COLUMNS.map((c) => (
            <th
              key={c.key}
              className="bg-accent border-b border-border text-center px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider"
            >
              {c.label}
            </th>
          ))}
        </tr>
      )}
      renderRow={(group) => {
            const isExpanded = !!expandedInvoices[group.invoiceNo];
            return (
              <>
                {/* Group Header Row */}
                <tr
                  className="bg-muted/60 cursor-pointer hover:bg-muted"
                  onClick={() => toggleInvoiceExpanded(group.invoiceNo)}
                >
                  <td className="sticky left-0 z-20 bg-muted/60 hover:bg-muted border-b px-4 py-3 font-bold text-foreground">
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground w-4 text-center">
                        {isExpanded ? "▼" : "▶"}
                      </span>
                      <span>Invoice: {group.invoiceNo}</span>
                    </div>
                  </td>
                  <td
                    colSpan={PENDING_COLUMNS.length}
                    className="border-b px-4 py-3 font-semibold text-muted-foreground"
                  >
                    <div className="flex gap-6 text-sm">
                      <span>
                        Date:{" "}
                        <span className="text-foreground">
                          {formatDateDash(group.invoiceDate)}
                        </span>
                      </span>
                      <span>
                        Vendor:{" "}
                        <span className="text-foreground">
                          {group.vendorName}
                        </span>
                      </span>
                      <span className="text-muted-foreground font-normal">
                        ({group.records.length} lift
                        {group.records.length > 1 ? "s" : ""})
                      </span>
                    </div>
                  </td>
                </tr>

                {/* Child Rows */}
                {isExpanded &&
                  group.records.map((rec: any) => {
                    const isChecked = selectedPendingIds.has(rec.id);
                    return (
                      <tr
                        key={rec.id}
                        className={cn(
                          "group transition-colors border-b border-border last:border-0",
                          isChecked
                            ? "bg-accent/60 text-accent-foreground font-medium"
                            : "odd:bg-card even:bg-muted/30 hover:bg-accent/30 text-foreground"
                        )}
                      >
                        <td
                          className={cn(
                            "sticky left-0 z-20 border-b text-center px-4 py-2 transition-colors",
                            isChecked
                              ? "bg-accent/60 group-hover:bg-accent/70"
                              : "bg-card group-hover:bg-accent/30"
                          )}
                        >
                          <div className="flex items-center justify-center gap-3">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) =>
                                handleCheckboxChange(rec, e.target.checked)
                              }
                              className="h-4 w-4 rounded border-input text-primary focus:ring-ring cursor-pointer"
                            />
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openForm([rec])}
                              className="h-8 px-3 text-xs font-medium border-input hover:bg-accent transition-colors whitespace-nowrap"
                            >
                              Serial Generation
                            </Button>
                          </div>
                        </td>
                        {PENDING_COLUMNS.map((col) => (
                          <td
                            key={col.key}
                            className="border-b border-border px-4 py-2 text-center text-foreground whitespace-nowrap"
                          >
                            {renderCell(rec.data, col.key)}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
              </>
            );
      }}
    />
  );
}
