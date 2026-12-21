"use client";

import React from "react";
import PaginatedTable from "@/components/paginated-table";
import { renderIndentCell } from "./create-indent";

interface CreateIndentHistoryProps {
  history: any[];
  columns: readonly { readonly key: string; readonly label: string }[];
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

export default function CreateIndentHistory({
  history,
  columns,
  page,
  pageSize,
  totalCount,
  onPageChange,
  onPageSizeChange,
  loading,
}: CreateIndentHistoryProps) {
  return (
    <PaginatedTable
      items={history}
      getRowKey={(rec: any) => rec.id}
      recordLabel="records"
      pageSizeOptions={[25, 50, 100]}
      fillHeight
      server={{ page, pageSize, totalCount, onPageChange, onPageSizeChange, loading }}
      renderHeader={() => (
        <tr className="hover:bg-transparent border-none bg-accent text-accent-foreground">
          {columns.map((c) => (
            <th key={c.key} className="bg-accent border-b border-border text-center px-4 py-3 font-bold whitespace-nowrap uppercase text-[11px] tracking-wider">
              {c.label}
            </th>
          ))}
        </tr>
      )}
      renderRow={(rec: any) => (
        <tr className="even:bg-muted/30 hover:bg-accent/30 transition-colors border-b border-border">
          {columns.map((col) => (
            <td key={col.key} className="border-b border-border px-4 py-2 text-center text-foreground whitespace-nowrap">
              {renderIndentCell(rec.data, col.key)}
            </td>
          ))}
        </tr>
      )}
    />
  );
}
