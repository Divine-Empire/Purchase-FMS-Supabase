# Stage UI / Table / Performance pattern — Serial Generation as reference

This documents the pattern built for the Serial Generation stage (`stage-pages/serial-generation/`)
so it can be repeated on other stage pages one at a time. Each section is self-contained: problem it
solves, the exact mechanism, and a step-by-step checklist to port it to a new stage.

Reference files (read these before porting anything):
- `stage-pages/serial-generation/serial-generation.tsx` — page shell, state, toolbar
- `stage-pages/serial-generation/serial-generation-pending.tsx` / `-history.tsx` — table column defs + row rendering
- `components/paginated-table.tsx` — shared table chrome
- `components/column-selector.tsx` + `hooks/use-column-visibility.ts` — column show/hide
- `hooks/use-debounce.ts` — generic debounce
- `app/api/serial-generation/route.ts` — server-paginated API
- `sql-queries/2026-12-19_serial-generation-view-to-rpc.sql` — the two parameterized RPC functions
  (`pfms_serial_generation_page`, `pfms_serial_generation_counts`) created directly on the live DB
  via `psql`, not applied through a migration tool — see "Performance pattern" below. These replace
  an earlier `pfms_serial_generation_feed` VIEW (now dropped) with the same query, parameterized.

---

## 1. UI Layout pattern

### Problem
The old stage pages used a `min-h-screen` page that scrolled as a whole, a big white header
"card", and a toolbar glued together with hardcoded colors (indigo/blue/amber) that didn't match
the app's own theme tokens or the OTP_Supabase sibling project's look.

### Mechanism — "fit-viewport" layout
Instead of `min-h-screen` + page-level scroll, the stage component becomes a fixed-height flex
column that never scrolls itself — only the table body scrolls, inside a fixed card.

```tsx
<div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
  <Tabs className="w-full flex-1 flex flex-col min-h-0 gap-2">
    <div className="shrink-0">               {/* toolbar — never scrolls */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Tabs, Search, Filters button, Columns button, action buttons */}
      </div>
    </div>

    <div className="flex-1 min-h-0">          {/* fills all remaining height */}
      <TabsContent value="pending" className="mt-0 outline-none h-full">
        <SerialGenerationPending fillHeight ... />
      </TabsContent>
      <TabsContent value="history" className="mt-0 outline-none h-full">
        <SerialGenerationHistory fillHeight ... />
      </TabsContent>
    </div>
  </Tabs>
</div>
```

Key points:
- The page's own root `main` wrapper (`layout-wrapper.tsx`) is shared by ~21 other pages and keeps
  `overflow-auto` — do **not** change it globally. Each stage page's own root div opts out of that
  scroll locally with `h-full ... overflow-hidden`, and only `PaginatedTable`'s inner body div
  scrolls (`overflow-auto`). This is what makes the change safe to do one stage at a time.
- `min-h-0` on every flex ancestor in the chain is mandatory — without it, flex children refuse to
  shrink and the inner scroll area silently expands the whole page instead of scrolling internally.

### Mechanism — toolbar in one row, no header card
One row holds: `TabsList` (Pending/History with count badges) → search `Input` → `Filters` button
(opens a small custom dialog, not full inline selects) → `ColumnSelector` → action buttons
(primary action + secondary "Form"/"Add" button), using `flex-wrap` so it reflows on narrow screens.
The Filters dialog is a hand-rolled `fixed inset-0` overlay (see lines ~1490-1565 of
`serial-generation.tsx`), not a `Dialog` component, because it needed to sit above the page without
fighting the page's own scroll container — copy that block verbatim and swap the filter fields.

### Mechanism — theme tokens, not hardcoded colors
Replace every hardcoded `indigo-*`, `slate-900`, `blue-*` className with the project's CSS-variable
based tokens (`app/globals.css` → `@theme inline`):

| Old (hardcoded)                          | New (token)                                   |
|-------------------------------------------|------------------------------------------------|
| `bg-slate-900 text-white` (table header)  | `bg-accent text-accent-foreground`             |
| `odd:bg-white even:bg-indigo-50/10`       | `odd:bg-card even:bg-muted/30`                 |
| `hover:bg-indigo-50/20`                   | `hover:bg-accent/30`                           |
| `border-slate-100` / `border-indigo-50`   | `border-border`                                |
| `text-slate-700` / `text-slate-900`       | `text-foreground` / `text-muted-foreground`    |
| `border-slate-200` (inputs/selects)       | `border-input`                                 |
| `focus:ring-indigo-500`                   | `focus:ring-ring`                              |
| `bg-indigo-50/50` (TabsList)              | `bg-muted`                                     |

The active tab / primary brand highlight (Pending/History active tab, the secondary "Form" action
button) uses the **sidebar's** brand-blue tokens specifically — `bg-sidebar-primary` /
`text-sidebar-primary-foreground` (`#2274B8`, the same blue as the active sidebar nav item) — not
the page's own `--primary` (which resolves to a dark navy/slate in this app's root theme). This was
an explicit choice so the page's accent color visually matches the sidebar's active-item color.

### Mechanism — column visibility (new, generic)
`hooks/use-column-visibility.ts` + `components/column-selector.tsx`: a small, dependency-free port
of OTP_Supabase's `use-stage-list.ts` column-visibility slice + `components/shared/column-selector.tsx`.
Each stage keeps its own `COLUMNS` array (`as const`); wrap it:

```tsx
const pendingColumnPanel = useColumnVisibility("pfms_<stage>_cols_pending", PENDING_COLUMNS);
const visiblePendingColumnsList = useMemo(
  () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
  [pendingColumnPanel.visible]
);
```
Pass `visiblePendingColumnsList` (not the raw constant) to the table component, and render
`<ColumnSelector options={PENDING_COLUMNS} visible={...} onToggle={...} onSelectAll={...} onHideAll={...} />`
next to Filters. If a tab has a pinned "Actions" column that must survive "Hide All", pass a
`Set(["actions"])` into `hideAll()`.

### Step-by-step to port to a new stage
1. Read the target stage's current page component fully; note its `PENDING_COLUMNS`/`HISTORY_COLUMNS`
   (or equivalent) and whatever filters it has.
2. Change the root wrapper div to the `h-full flex flex-col ... overflow-hidden` shape; move the
   toolbar into a `shrink-0` block; wrap `TabsContent` in a `flex-1 min-h-0` div.
3. Remove the big header "card" if present; fold its controls into the one toolbar row.
4. Replace hardcoded color classNames using the table above (table header/rows especially).
5. Swap the active-tab/primary-action button color to `bg-sidebar-primary` / `text-sidebar-primary-foreground`.
6. Add `useColumnVisibility` + `ColumnSelector` for that stage's columns (unique `localStorage` key
   per stage, e.g. `pfms_<stage>_cols_pending`).
7. `npx tsc --noEmit` after each sub-step, not just at the end — these are all presentational
   changes with no business-logic risk, but a stray prop-type mismatch is easy to miss otherwise.

---

## 2. Table pattern — `PaginatedTable`

### Problem
Every stage had its own copy-pasted table markup: a fixed `maxBodyHeight="65vh"` guess, no
consistent rows-per-page control, inconsistent sticky-header behavior.

### Mechanism
`components/paginated-table.tsx` is a generic, headless-ish wrapper: the caller supplies
`renderHeader()` (one `<tr>` for `<thead>`) and `renderRow(item, index)` (one or more `<tr>`s per
item); the component owns the card chrome, sticky header, "Rows per page" select, and
prev/next page controls. It supports two modes:

- **Client mode** (no `server` prop): `items` is the *entire* dataset; the component slices it
  internally based on its own `page`/`pageSize` state. Good enough for a stage whose full dataset
  is small and already fetched in one shot.
- **Server mode** (`server` prop supplied): `items` is *only the current page's rows* already
  fetched from the API; `page`/`pageSize`/`totalCount` and the `onPageChange`/`onPageSizeChange`
  callbacks are all owned by the parent page component. An absolute-positioned overlay spinner
  (`server.loading`) shows over the existing rows instead of unmounting the table, so paging/
  searching doesn't flash the table away.

```tsx
<PaginatedTable
  items={pendingRows}                 // current page only, in server mode
  getRowKey={(r) => r.id}
  recordLabel="records"
  pageSizeOptions={[25, 50, 100]}
  fillHeight                          // fills the flex-1 min-h-0 wrapper from the layout pattern
  renderHeader={() => <tr>...</tr>}
  renderRow={(r) => <tr>...</tr>}
  server={{
    page, pageSize, totalCount,
    onPageChange: setPage,
    onPageSizeChange: (s) => { setPageSize(s); setPage(1); },
    loading: tabLoading,
  }}
/>
```

### Step-by-step to port to a new stage
1. Decide client vs server mode — server mode only makes sense once that stage's API route is
   also rewritten per the Performance pattern below (section 3). Don't wire `server` mode against
   an API that still returns the whole table; that just adds complexity for no benefit.
2. Extract the stage's existing `<table>` JSX into two small presentational components mirroring
   `serial-generation-pending.tsx` / `-history.tsx` (one function that returns `renderHeader`, one
   for `renderRow`, both taking the already-fetched/paged rows + callbacks as props).
3. Replace the old manual pagination/slicing code in the page component with `PaginatedTable`'s
   `server` prop wiring (see section 3 for where `page`/`pageSize`/`totalCount` come from).
4. `pageSizeOptions={[25, 50, 100]}` matches the Serial Generation convention (no `10`) — keep it
   consistent across stages unless a stage has a specific reason not to.

---

## 3. Performance pattern — server-side pagination/search/debounce

### Problem (generalizes beyond Serial Generation)
Any stage whose API route fetches the *entire* table (or several entire tables) on every page
load — then paginates/searches/sorts in JS — will have the same symptom: large payload (MBs),
multi-second response time, and it gets worse every month as the table grows. This is almost
always because "Pending" is defined as an anti-join ("parent rows with NO matching child row"),
which PostgREST/`supabase-js` cannot paginate directly without a SQL-side helper.

### Mechanism, step by step
1. **Identify the anti-join.** Find the exact condition that makes a row "pending" vs "history"
   (here: a `pfms_material-received` row is pending until it has ≥1 row in `pfms_serial-number`
   for its `liftNo`). If the stage's pending/history split does *not* depend on a child table at
   all (e.g. a plain status column already on the parent row), you can likely skip straight to
   step 3 — no view is needed, see the "Options" note below.
2. **Write two parameterized SQL functions** (not a view — see the "VIEW vs RPC" note below for why
   this is now the recommended default) that do the same join/anti-join/sort/filter logic as a view
   would, but take the filters as arguments instead of baking them into a fixed query: one that
   returns a page of rows, one that returns both tab counts in a single round trip. Pattern (adapt
   table/column names — see `sql-queries/2026-12-19_serial-generation-view-to-rpc.sql` for a full
   worked example):
   ```sql
   CREATE OR REPLACE FUNCTION pfms_<stage>_page(
     p_tab text, p_role text DEFAULT NULL, p_access text DEFAULT 'ALL',
     p_location text DEFAULT 'All', p_search text DEFAULT NULL,
     p_sort_desc boolean DEFAULT false, p_limit int DEFAULT 25, p_offset int DEFAULT 0
   )
   RETURNS TABLE (/* every column the page needs, with exact live column types — check via
                    psql `\d "<table>"`, a mismatch fails at call time, not at CREATE FUNCTION time */)
   LANGUAGE sql STABLE AS $$
     WITH base AS (
       SELECT parent.*, COALESCE(child_agg.child_count, 0) AS child_count,
         CASE WHEN COALESCE(child_agg.child_count, 0) = 0 THEN 'pending' ELSE 'history' END AS status,
         NULLIF(regexp_replace(parent."indentNo", '\D', '', 'g'), '')::bigint AS indent_num_sort
       FROM pfms_<parent_table> parent
       LEFT JOIN (SELECT "liftNo", COUNT(*) AS child_count FROM pfms_<child_table> GROUP BY "liftNo")
         child_agg ON child_agg."liftNo" = parent."liftNo"
       -- any other joins (vendor/indent/PO) go here
     )
     SELECT * FROM base b
     WHERE b.status = p_tab
       AND (UPPER(COALESCE(p_role,'')) = 'ADMIN' OR UPPER(COALESCE(p_access,'ALL')) = 'ALL' OR b.purchaser ILIKE p_access)
       AND (p_location IS NULL OR p_location = 'All' OR b."warehouseLocation" = p_location)
       AND (p_search IS NULL OR p_search = '' OR b."indentNo" ILIKE '%'||p_search||'%' /* OR other columns */)
     ORDER BY
       CASE WHEN p_sort_desc THEN b.indent_num_sort END DESC NULLS LAST,
       CASE WHEN NOT p_sort_desc THEN b.indent_num_sort END ASC NULLS LAST
     LIMIT p_limit OFFSET p_offset;
   $$;
   -- plus a sibling pfms_<stage>_counts(p_role, p_access, p_location, p_search) returning
   -- (pending_count bigint, history_count bigint) over the same `base`/filter logic, no LIMIT.
   GRANT EXECUTE ON FUNCTION pfms_<stage>_page(text,text,text,text,text,boolean,int,int) TO anon, authenticated;
   GRANT EXECUTE ON FUNCTION pfms_<stage>_counts(text,text,text,text) TO anon, authenticated;
   ```
   Run this directly against the live DB via `psql` (see "DB access" note below) or have the user
   run it in the Supabase SQL editor — **never** via the `claude.ai Supabase` MCP tools in this
   environment without first confirming `mcp__claude_ai_Supabase__get_project` resolves to the
   *same* project ref as the app's own `SUPABASE_URL` (it did not, for this project — it pointed at
   an unrelated `hos-orders` project).
   - Sanity-check immediately with a read-only `SELECT * FROM pfms_<stage>_counts('ADMIN','ALL','All',NULL)`
     and compare against whatever count the current (slow) UI already shows, before building any app
     code on top of it.
3. **Rewrite the GET route** for that stage to accept `tab`, `page`, `pageSize`, `search`,
   `indentFilter`/sort, `location`, and (if applicable) `role`/`records` query params, and call the
   RPC functions instead of a view:
   ```ts
   const feedParams = { p_role: role, p_access: role === "ADMIN" ? "ALL" : access, p_location: location, p_search: search || null };
   const { data: counts } = await supabase.rpc("pfms_<stage>_counts", feedParams).single();
   const { data: rows } = await supabase.rpc("pfms_<stage>_page", {
     ...feedParams, p_tab: tab, p_sort_desc: indentFilter === "decreasing",
     p_limit: pageSize, p_offset: (page - 1) * pageSize,
   });
   ```
   - One shared `feedFilterParams(params)` helper builds the params object for both the page-fetch
     RPC call and the separate lightweight `?counts=true` endpoint's RPC call — this guarantees the
     badges and the actual paginated results can never disagree.
   - `.rpc(...).single()` isn't typed without generated Supabase types; cast the result (`as any`)
     rather than fighting the generic — not worth generating types for one function.
   - Only look up denormalized display data (item codes, vendor codes, etc.) for the names
     *actually present on the current page* (`.in("item_name", pageItemNames)`), never the whole
     catalog.
   - If the stage has a small "bypass" or "direct entry" side-table that isn't part of the view
     (like `pfms_direct_serial_numbers` here), do **not** special-case it to "only page 1" — compute
     its full filtered list once per request (it's small), then math out which slice of the
     *virtual combined sequence* (side-table rows first, then view rows) falls in
     `[overallStart, overallEnd)` for the requested page, and offset the view's own `.range()` call
     by `max(0, overallStart - sideTableTotal)`. Getting this wrong silently breaks
     pagination consistency (`totalCount` differing page to page) — always verify by fetching page 1
     and page 2 and checking `totalCount` matches on both.
4. **Debounce search client-side.** `hooks/use-debounce.ts` (generic, ~10 lines) — bind the input's
   `value` to instant local state, but only feed the *debounced* value (400ms) into the fetch
   effect's dependency array. This is what turns "search re-fetches on every keystroke" into
   "search re-fetches ~400ms after the user stops typing."
5. **Wire `PaginatedTable`'s `server` prop** (section 2) to this new paginated fetch: page/pageSize
   state lives in the page component (one pair per tab, so switching tabs doesn't reset the other
   tab's position), a single `useEffect` re-fetches whichever tab is active whenever its
   page/pageSize/search/filters change, and a `refreshNonce` counter forces a re-fetch after any
   mutation (create/update) without needing every mutation handler to know the fetch internals.
6. **Selection across pages.** If the stage lets users multi-select rows for a bulk action, keep a
   `Map<id, fullRecordObject>` alongside the `Set<id>` of selected ids — once pages are server-fetched,
   a selected row's full data is no longer sitting in one big in-memory array once the user pages away.

### Verifying the win
Measure before/after with `curl -w "%{size_download} bytes, %{time_total}s\n"` (or the Network tab)
against the *old* no-params GET vs the *new* `?tab=pending&page=1&pageSize=25` GET. For Serial
Generation this went from ~4.3MB/14-15s to ~17-35KB/<1s.

---

## Your question: is a SQL VIEW the *only* way to hit ms-level response times, or can this be done without one?

**Short answer: a view (or something equivalent to it) is the only way to make the *pending anti-join
itself* fast and paginate correctly — but a view is not special magic, it's just one of several ways
to push the same computation into Postgres instead of Node. Here are the real options, cheapest to
most involved:**

1. **A plain `VIEW`.** Zero storage cost, always reflects live data, but every query against it
   still does the full join + aggregation at query time — Postgres's planner is good at this with
   the right indexes, but it's not pre-computed, and it's a fixed query (no parameters: filters have
   to be layered on afterward via `.eq()`/`.ilike()`/`.range()`). This is fine when the underlying
   tables are tens of thousands of rows — the join is cheap enough that "computed on every request"
   is already sub-100ms — but **option 4 (RPC) is now the recommended default** over this for new
   stages, since it costs nothing extra and is strictly more flexible (see the "Update" note below).

2. **A `MATERIALIZED VIEW`**, refreshed on a schedule or via a trigger/`pg_notify`, if the join
   itself becomes expensive (hundreds of thousands+ rows, multiple joins, slow aggregates). Reads
   become a flat table scan (fastest possible), but data can be stale between refreshes — you'd
   need `REFRESH MATERIALIZED VIEW CONCURRENTLY` on a cron or after every write to the underlying
   tables. More moving parts; only worth it once a plain view's query time actually shows up as the
   bottleneck (check with `EXPLAIN ANALYZE`).

3. **A denormalized `status` column on the parent table itself**, kept in sync with a trigger on
   the child table's insert/delete (e.g. `pfms_material-received.status` flips to `'history'` the
   moment a matching `pfms_serial-number` row is inserted). This avoids a join *and* a view entirely
   — queries become a plain `.eq("status", "pending")` on an indexed column, which is as fast as it
   gets. Trade-off: you now own a trigger that must never drift out of sync with reality, and a
   migration to backfill the column for existing rows. This is the "most work up front, fastest at
   read time" option — worth it only for a stage with very high read volume.

4. **An RPC function (`CREATE FUNCTION ... RETURNS TABLE`)** instead of a view, callable via
   `supabase.rpc(...)`. Functionally similar to a view for this use case (same anti-join problem,
   same need for indexes), but lets you do more complex logic/parameters server-side in one
   round-trip instead of layering `.eq()`/`.ilike()` calls in JS. Overkill unless the filtering logic
   genuinely can't be expressed as PostgREST query-builder calls.

5. **Without touching the DB at all — just better indexing + `EXPLAIN ANALYZE`.** Sometimes the
   "whole table download" problem is masking a much simpler fix: the join/filter was never properly
   indexed, so even a reasonably-sized query was doing a sequential scan. Always check
   `EXPLAIN ANALYZE` on the view's defining query before assuming a materialized view or trigger is
   needed — for a few thousand rows like this project, a view with the right indexes on the join
   keys (`liftNo`, `indentNo`) is usually enough, and that's exactly what we verified here
   (sub-second responses, no materialization needed).

**What you do NOT get for free without some server-side computation**: "partial data load without a
view" only works for pagination/sorting over a column that already lives on the parent row with no
cross-table condition. The moment "pending" means "no matching child row exists," `.range()` cannot
correctly paginate that in isolation — PostgREST/postgrest-js has no concept of "give me rows 26-50
of the rows with zero children" without the anti-join being resolved server-side first, in a view,
a materialized view, a denormalized column, or an RPC. Partial/lazy *loading* (pagination) and a
*correct anti-join* are two separate problems — pagination alone (option: just paginate the raw
parent table and filter for "no children" row-by-row in JS per page) would silently return pages
with fewer than `pageSize` rows, or empty pages before the real end of data, because you can't know
how many parent rows will survive the filter until you've checked each one against the child table.
That's the actual reason a view (or an equivalent) was necessary here, not just "for speed."

**Update — Serial Generation now uses option 4 (RPC), not the view.** After comparing against
OTP_Supabase's pagination (it turned out to independently use the identical VIEW + `NOT EXISTS`
pattern for its own pending tabs — it doesn't avoid the anti-join either, it just skips true
server-side pagination on small result sets and paginates client-side instead), we replaced
`pfms_serial_generation_feed` with two `LANGUAGE sql STABLE` functions:
`pfms_serial_generation_page(p_tab, p_role, p_access, p_location, p_search, p_sort_desc, p_limit,
p_offset)` for rows and `pfms_serial_generation_counts(p_role, p_access, p_location, p_search)` for
both tab badge counts in one round trip. Same join/anti-join logic as the view, just parameterized
instead of baked in — no persistent view object, and filters/sort/pagination are passed as function
arguments instead of being layered on with `.eq()`/`.ilike()`/`.range()` against a fixed view.
Verified byte-for-byte identical row order, totals, and filtered counts against the old view before
dropping it (`DROP VIEW pfms_serial_generation_feed`) — see
`sql-queries/2026-12-19_serial-generation-view-to-rpc.sql`. This is the better default for any new
stage with an anti-join "pending" condition: write the RPC functions directly, skip the
VIEW-then-migrate-to-RPC detour, since a view is strictly less flexible (one fixed query, can't take
parameters, columns can only be appended via `CREATE OR REPLACE VIEW`) with no corresponding benefit
over a function at this data scale.

---

## Sidebar counts → RPC: status

**Done.** Implemented as `pfms_sidebar_stage_counts(p_role text, p_access text)`, a SQL function
(not a view — functions don't have the "can't reorder columns" restriction views do, which doesn't
matter here anyway) covering all 18 stage counts the old `/api/dashboard` in-memory loop computed
(see `sql-queries/2026-12-18_sidebar-stage-counts-rpc.sql` for the exact definition, created
directly on the live DB via `psql`, same as the Serial Generation view — not applied through a
migration tool in this repo).

- Verified byte-for-byte against the old in-memory computation for all 18 stages, both as
  `ADMIN`/`ALL` (sees everything) and as two different restricted purchasers — every number matched
  exactly before the switchover.
- `app/api/dashboard/route.ts`'s `GET` now branches on `?fields=counts` (the Sidebar's only use of
  this endpoint) **before** touching `fetchRawDashboardData()` at all, and calls the RPC instead —
  the Sidebar no longer pays for the giant paginated indent-join query. Response size dropped to a
  few hundred bytes; wall time is now a bounded ~1-1.5s RPC round trip instead of the multi-second
  (up to ~20s on a cold 45s cache) full indent-join query it used to share with the main Dashboard
  page.
- The **full Dashboard page** (no `?fields=counts`) deliberately still uses the old heavy
  `fetchRawDashboardData()` + in-memory path, unchanged — it needs `overviewItems`, `purchaseItems`,
  `inTransitItems`, `receivedItems`, `warrantyItems`, `topReceivedOrders`, and per-stage *overdue*
  flags (`stageOverdueCounts`), none of which the RPC computes. Calling the RPC there too would be a
  pure extra round trip for data the page already gets for free as a byproduct of the fetch it has
  to do anyway for everything else — so it was intentionally left alone. A full migration of the
  Dashboard page itself (overview arrays + top-vendor aggregation + overdue timestamps, all in SQL)
  is a separate, larger follow-up if the full page's own load time ever needs the same treatment.
- `computeDashboardData`'s `countsOnly` parameter and its internal `if (!countsOnly)` guards (8
  call sites) are now dead code — `GET` never passes `true` anymore, since that whole branch moved
  to the RPC path above `fetchRawDashboardData()`. Left in place rather than refactored out, to
  avoid touching an already-large, business-critical function more than necessary for this change;
  safe to clean up later as a pure deletion with no behavior change.
