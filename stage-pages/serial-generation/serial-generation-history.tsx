"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import { Loader2, Eye, Download } from "lucide-react";
import PaginatedTable from "@/components/paginated-table";

interface SerialGenerationHistoryProps {
  history: any[];
  HISTORY_COLUMNS: readonly { readonly key: string; readonly label: string }[];
  openHistoryDetails: (record: any) => void;
  handleDownloadAllPDF: (record: any) => void;
  pdfGeneratingId: string | null;
  renderCell: (data: any, key: string) => React.ReactNode;
  fillHeight?: boolean;
  server?: any;
}

export default function SerialGenerationHistory({
  history,
  HISTORY_COLUMNS,
  openHistoryDetails,
  handleDownloadAllPDF,
  pdfGeneratingId,
  renderCell,
  fillHeight,
  server,
}: SerialGenerationHistoryProps) {
  return (
    <PaginatedTable
      items={history}
      getRowKey={(rec: any) => rec.id}
      server={server}
      recordLabel="records"
      pageSizeOptions={[25, 50, 100]}
      fillHeight={fillHeight}
      renderHeader={() => (
        <tr className="hover:bg-transparent border-none bg-slate-900 text-white">
          {HISTORY_COLUMNS.map((c) => (
            <th
              key={c.key}
              className="bg-slate-900 border-b border-slate-800 text-center px-4 py-3 font-bold text-white whitespace-nowrap uppercase text-[11px] tracking-wider"
            >
              {c.label}
            </th>
          ))}
        </tr>
      )}
      renderRow={(rec: any) => (
            <tr
              className="even:bg-slate-50/30 hover:bg-indigo-50/20 transition-colors border-b border-slate-100"
            >
              {HISTORY_COLUMNS.map((col) => (
                <td
                  key={col.key}
                  className="border-b border-slate-100 px-4 py-2 text-center text-slate-700 whitespace-nowrap"
                >
                  {col.key === "actions" ? (
                    <div className="flex items-center justify-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-blue-600 hover:text-blue-800 hover:bg-blue-50"
                        onClick={() => openHistoryDetails(rec)}
                        title="View Details"
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-green-600 hover:text-green-800 hover:bg-green-50"
                        onClick={() => handleDownloadAllPDF(rec)}
                        disabled={pdfGeneratingId !== null}
                        title="Download PDF"
                      >
                        {pdfGeneratingId === rec.id ? (
                          <Loader2 className="h-4 w-4 animate-spin text-green-600" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                      </Button>
                    </div>
                  ) : (
                    renderCell(rec.data, col.key)
                  )}
                </td>
              ))}
            </tr>
      )}
    />
  );
}
