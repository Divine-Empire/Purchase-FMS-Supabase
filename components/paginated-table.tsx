"use client";

import { Fragment, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";

const DEFAULT_PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

interface ServerPaging {
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading?: boolean;
}

interface PaginatedTableProps<T> {
  /** In client mode, the full array (sliced internally). In server mode, just the current page's rows. */
  items: T[];
  /** Content of the single <tr> that goes inside <thead> (sticky header). */
  renderHeader: () => React.ReactNode;
  /** One or more <tr> rows for a given item — may return a React.Fragment. */
  renderRow: (item: T, index: number) => React.ReactNode;
  getRowKey: (item: T, index: number) => string | number;
  pageSizeOptions?: number[];
  defaultPageSize?: number;
  /** What a "row" represents, for the "Showing X-Y of Z <label>" footer text. */
  recordLabel?: string;
  maxBodyHeight?: string;
  /** Fill the parent's height exactly (flex layout) instead of capping at maxBodyHeight. */
  fillHeight?: boolean;
  /** When set, pagination state/slicing is owned by the caller (server-paginated data) instead of this component. */
  server?: ServerPaging;
}

// Shared pagination chrome (card, sticky header, rows-per-page, page nav) for stage tables —
// wraps whatever header/row markup the caller already has, so each stage keeps its own column
// layout. Currently only wired into Serial Generation; other stages are untouched.
export default function PaginatedTable<T>({
  items,
  renderHeader,
  renderRow,
  getRowKey,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  defaultPageSize = 25,
  recordLabel = "records",
  maxBodyHeight = "65vh",
  fillHeight = false,
  server,
}: PaginatedTableProps<T>) {
  const [clientPageSize, setClientPageSize] = useState(defaultPageSize);
  const [clientPage, setClientPage] = useState(1);

  const page = server ? server.page : clientPage;
  const pageSize = server ? server.pageSize : clientPageSize;
  const totalCount = server ? server.totalCount : items.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const setPage = (p: number) => (server ? server.onPageChange(p) : setClientPage(p));
  const setPageSize = (s: number) => {
    if (server) server.onPageSizeChange(s);
    else { setClientPageSize(s); setClientPage(1); }
  };

  // Clamp back onto a valid page whenever the item count or page size shrinks it out of range
  // (client mode only — server mode's page is owned by the caller).
  useEffect(() => {
    if (!server && clientPage > totalPages) setClientPage(totalPages);
  }, [server, clientPage, totalPages]);

  const startIdx = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIdx = Math.min(page * pageSize, totalCount);
  const pageItems = server ? items : items.slice(startIdx - 1, endIdx);

  return (
    <div className={`border border-border rounded-lg bg-card overflow-hidden ${fillHeight ? "h-full flex flex-col" : ""}`}>
      <div
        className={fillHeight ? "flex-1 min-h-0 overflow-auto relative" : "overflow-auto relative"}
        style={fillHeight ? undefined : { maxHeight: maxBodyHeight }}
      >
        {server?.loading && (
          <div className="absolute inset-0 z-40 flex items-start justify-center bg-card/60 pt-10">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        )}
        <table className="w-full caption-bottom text-sm border-separate border-spacing-0 min-w-max">
          <thead className="sticky top-0 z-30 bg-accent shadow-xs border-none text-center">
            {renderHeader()}
          </thead>
          <tbody>
            {pageItems.map((item, i) => (
              <Fragment key={getRowKey(item, i)}>{renderRow(item, i)}</Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-border bg-muted/40 text-sm text-muted-foreground">
        <div className="flex items-center gap-2">
          <span>Rows per page:</span>
          <select
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
            className="h-8 rounded-md border border-input bg-card px-2 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          >
            {pageSizeOptions.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </div>

        <span>
          {totalCount === 0 ? `No ${recordLabel}` : `Showing ${startIdx}-${endIdx} of ${totalCount} ${recordLabel}`}
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPage(Math.max(1, page - 1))}
            disabled={page <= 1}
            className="h-8 w-8 flex items-center justify-center rounded-md border border-input bg-card disabled:opacity-40 disabled:cursor-not-allowed hover:bg-accent"
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="font-medium text-foreground">Page {page} of {totalPages}</span>
          <button
            type="button"
            onClick={() => setPage(Math.min(totalPages, page + 1))}
            disabled={page >= totalPages}
            className="h-8 w-8 flex items-center justify-center rounded-md border border-input bg-card disabled:opacity-40 disabled:cursor-not-allowed hover:bg-accent"
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
