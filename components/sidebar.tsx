"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import {
  X, LogOut, LayoutDashboard, ChevronRight, ChevronsLeft, ChevronsRight
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { STAGES, MASTER_SUB_STAGES, isStageAccessGranted } from "@/lib/constants";
import { SIDEBAR_COUNTS_INVALIDATED_EVENT } from "@/lib/sidebar-events";

export default function Sidebar({ isOpen, setIsOpen }: { isOpen: boolean; setIsOpen: (v: boolean) => void }) {
  const { pageAccess, role, records, logout, isLoading: authLoading } = useAuth();
  const pathname = usePathname();
  // Auto-expanded whenever a Master sub-page is open (e.g. on a hard refresh landing
  // directly on /stages/master/items), same as SSS/LTO's Master nav group.
  const [masterExpanded, setMasterExpanded] = useState(() => pathname?.startsWith("/stages/master") ?? false);
  // Desktop collapse-to-rail, persisted — same pattern as LTO's sidebar.
  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("pfms-sidebar-collapsed") === "true";
  });
  // Temporarily re-expands a collapsed rail on hover (desktop pointer devices only).
  const [peek, setPeek] = useState(false);
  const peekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const railOnly = collapsed && !peek;

  useEffect(() => {
    window.localStorage.setItem("pfms-sidebar-collapsed", String(collapsed));
  }, [collapsed]);

  const handleSidebarMouseEnter = () => {
    if (!collapsed) return;
    if (!window.matchMedia("(hover: hover) and (min-width: 1024px)").matches) return;
    if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
    setPeek(true);
  };
  const handleSidebarMouseLeave = () => {
    if (!collapsed) return;
    peekTimerRef.current = setTimeout(() => setPeek(false), 150);
  };

  const [counts, setCounts] = useState<Record<string, number>>({});
  // True while a counts fetch is in flight — lets an invalidation event skip
  // starting a duplicate request if one is already pending.
  const isFetchingRef = useRef(false);
  // Stamps each fetch so a slower, older request can't overwrite the state
  // with stale counts after a newer one (e.g. from a role/records change)
  // has already completed.
  const latestRequestIdRef = useRef(0);
  // Tracks the last role/records fetched so React Strict Mode's dev double-mount
  // doesn't fire a duplicate /api/dashboard?fields=counts request on initial load.
  const lastFetchedAuthKeyRef = useRef<string | null>(null);

  const handleLogout = () => {
    logout();
    setIsOpen(false);
  };

  // Helper to check if a page is allowed
  const isPageAllowed = useCallback((pageName: string) => {
    if (pageName === "Master") {
      return role?.toUpperCase() === "ADMIN";
    }
    return isStageAccessGranted(pageName, pageAccess, role);
  }, [pageAccess, role]);

  const filteredStages = STAGES.filter(stage => isPageAllowed(stage.name));
  const showDashboard = isPageAllowed("Dashboard");

  // Determine active state helper
  const isActive = (path: string) => {
    if (path === "/") return pathname === "/";
    return pathname === path || pathname.startsWith(`${path}/`);
  };

  const fetchCounts = useCallback(async () => {
    // Stamp this call. Always runs (never dropped by the in-flight guard) —
    // a role/records change must never be skipped just because a previous
    // fetch for the old role/records is still in flight.
    const requestId = ++latestRequestIdRef.current;
    isFetchingRef.current = true;
    try {
      // role/records scope the badge counts to this user's purchaser access
      // (mirrors canViewPurchaserRecord filtering already applied on the
      // individual stage pages), so a restricted user's sidebar badge
      // matches what they actually see when they open that stage.
      const params = new URLSearchParams();
      params.set("fields", "counts");
      if (role) params.set("role", role);
      if (records) params.set("records", records);
      const response = await fetch(`/api/dashboard?${params.toString()}`);
      const result = await response.json();
      // A newer fetch may have started (and even finished) while this one
      // was in flight — ignore this response if it's no longer the latest.
      if (requestId !== latestRequestIdRef.current) return;
      if (result.success && result.data && result.data.stageCounts) {
        const stageCounts = result.data.stageCounts;
        const newCounts: Record<string, number> = {
          "Create Indent": stageCounts["Indent Approval"] || 0,
          ...stageCounts
        };
        setCounts(newCounts);
      }
    } catch (e) {
      console.error("Failed to fetch sidebar counts:", e);
    } finally {
      // Only clear the in-flight flag if a newer request hasn't already
      // taken over — otherwise this would mark "not fetching" while the
      // newer one is still running.
      if (requestId === latestRequestIdRef.current) isFetchingRef.current = false;
    }
  }, [role, records]);

  // Fetch once on mount, and again whenever role/records change. Previously
  // this also re-ran on every pathname change, which meant every client-side
  // navigation anywhere in the app re-triggered the full (heavy) /api/dashboard
  // computation just to refresh sidebar badge counts. Counts now only refresh
  // on mount, on role/records change, or via the invalidation event below —
  // no interval, no polling, no automatic refresh on tab visibility.
  useEffect(() => {
    if (authLoading) return;
    const authKey = `${role || ""}|${records || ""}`;
    if (lastFetchedAuthKeyRef.current === authKey) return;
    lastFetchedAuthKeyRef.current = authKey;
    fetchCounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, role, records]);

  // Keep the Master group expanded while any of its sub-pages is active, so navigating
  // between e.g. Items and Vendors (client-side) never collapses it out from under the user.
  useEffect(() => {
    if (pathname?.startsWith("/stages/master")) setMasterExpanded(true);
  }, [pathname]);

  // Event-driven refresh: no interval, no polling, no visibility-triggered
  // auto-refresh. Mutation handlers across the app call
  // invalidateSidebarCounts() once their write is confirmed successful
  // (see lib/sidebar-events.ts); this just listens and refetches. The guard
  // inside fetchCounts (isFetchingRef) already collapses a burst of these
  // events fired close together into skipped duplicate requests.
  useEffect(() => {
    const handleInvalidate = () => {
      if (isFetchingRef.current) return;
      fetchCounts();
    };
    window.addEventListener(SIDEBAR_COUNTS_INVALIDATED_EVENT, handleInvalidate);
    return () => {
      window.removeEventListener(SIDEBAR_COUNTS_INVALIDATED_EVENT, handleInvalidate);
    };
  }, [fetchCounts]);

  return (
    <>
      {/* Sidebar */}
      <aside
        onMouseEnter={handleSidebarMouseEnter}
        onMouseLeave={handleSidebarMouseLeave}
        style={{ fontFamily: "var(--font-inter)" }}
        className={`fixed lg:static top-0 left-0 h-full lg:h-auto bg-sidebar border-r border-sidebar-border transform transition-all duration-300 ease-in-out z-40 flex flex-col
        ${isOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}
        ${railOnly ? "w-64 lg:w-16" : "w-64"}`}
      >
        {/* Sidebar header — fixed, never scrolls. Renders on mobile too (inside this
            slide-in overlay only, never as a second page-level header) with its own
            close button, matching the Order-to-Payment mobile panel pattern. */}
        <div className={`flex h-14 shrink-0 items-center gap-2.5 px-4 border-b border-sidebar-border ${railOnly ? "justify-center px-2" : "justify-between lg:justify-start"}`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <Image src="/divine-logo.svg" alt="" width={29} height={29} className="shrink-0 h-[29px] w-auto" />
            {!railOnly && (
              <div className="min-w-0 leading-tight">
                <p className="text-lg font-semibold text-sidebar-foreground truncate">Purchase-App</p>
                <p className="text-xs text-muted-foreground truncate">Divine Empire Pvt. Ltd.</p>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="lg:hidden text-sidebar-foreground shrink-0"
            aria-label="Close menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable nav list — only this area scrolls */}
        <div className="px-2 py-2 overflow-y-auto overflow-x-hidden flex-1 scrollbar-hide flex flex-col">
          {/* Dashboard Button */}
          {showDashboard && (
            <Button
              variant={pathname === "/" ? "default" : "ghost"}
              className={`w-full mb-4 ${pathname === "/" ? "bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary/90" : ""} ${railOnly ? "justify-center px-0" : "justify-start"}`}
              asChild
              onClick={() => setIsOpen(false)}
            >
              <Link href="/" title="Dashboard">
                <LayoutDashboard className={`w-5 h-5 flex-shrink-0 ${railOnly ? "" : "mr-3"}`} />
                {!railOnly && "Dashboard"}
              </Link>
            </Button>
          )}

          {/* Stage Buttons */}
          <div className="space-y-1">
            {filteredStages.map((stage) => {
              const stagePath = `/stages/${stage.slug}`;
              const Icon = stage.icon;
              const count = counts[stage.name] || 0;

              // Master is a collapsible group of sub-stages (same pattern as SSS/LTO's own
              // Master nav) instead of a single link — see lib/constants.ts MASTER_SUB_STAGES.
              if (stage.slug === "master") {
                const masterActive = isActive(stagePath);
                return (
                  <div key={stage.num}>
                    <Button
                      variant={masterActive && !masterExpanded ? "default" : "ghost"}
                      className={`w-full text-sm transition-colors duration-200 ${masterActive && !masterExpanded ? "bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary/90" : ""} ${railOnly ? "justify-center px-0" : "justify-start"}`}
                      title="Master"
                      onClick={() => {
                        if (railOnly) setCollapsed(false);
                        setMasterExpanded((v) => !v);
                      }}
                      aria-expanded={masterExpanded}
                    >
                      <Icon className={`w-5 h-5 flex-shrink-0 ${railOnly ? "" : "mr-3"}`} />
                      {!railOnly && (
                        <>
                          <span className="truncate flex-grow text-left">{stage.name}</span>
                          <ChevronRight
                            className={`w-4 h-4 flex-shrink-0 transition-transform duration-200 ${masterExpanded ? "rotate-90" : ""}`}
                          />
                        </>
                      )}
                    </Button>
                    {masterExpanded && !railOnly && (
                      <div className="mt-1 ml-4 space-y-0.5 border-l border-sidebar-border pl-3">
                        {MASTER_SUB_STAGES.map((sub) => {
                          const subPath = `${stagePath}/${sub.slug}`;
                          const subActive = isActive(subPath);
                          return (
                            <Link
                              key={sub.slug}
                              href={subPath}
                              onClick={() => setIsOpen(false)}
                              className={`relative flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors duration-200 ${
                                subActive
                                  ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                                  : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
                              }`}
                            >
                              {subActive && (
                                <span className="absolute -left-[13px] h-1.5 w-1.5 rounded-full bg-sidebar-lime" />
                              )}
                              <span className="truncate">{sub.name}</span>
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }

              const stageActive = isActive(stagePath);
              return (
                <Button
                  key={stage.num}
                  variant={stageActive ? "default" : "ghost"}
                  className={`relative w-full text-sm transition-colors duration-200 ${stageActive ? "bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary/90 before:content-[''] before:absolute before:left-0 before:top-1/2 before:-translate-y-1/2 before:h-5 before:w-0.5 before:bg-sidebar-lime before:rounded-r" : ""} ${railOnly ? "justify-center px-0" : "justify-start"}`}
                  asChild
                  onClick={() => setIsOpen(false)}
                  title={railOnly ? stage.name : undefined}
                >
                  <Link href={stagePath} className="flex items-center w-full">
                    <Icon className={`w-5 h-5 flex-shrink-0 ${railOnly ? "" : "mr-3"}`} />
                    {!railOnly && <span className="truncate flex-grow text-left">{stage.name}</span>}
                    {count > 0 && !railOnly && (
                      <span className={`ml-auto text-[10px] rounded-full px-2 py-0.5 font-bold leading-none min-w-[20px] text-center flex-shrink-0 transition-all ${stageActive
                          ? "bg-white text-sidebar-primary shadow-sm"
                          : "bg-sidebar-primary text-white shadow-sm"
                        }`}>
                        {count}
                      </span>
                    )}
                  </Link>
                </Button>
              );
            })}
          </div>
        </div>

        {/* Sidebar footer — fixed, never scrolls: collapse toggle + logout */}
        <div className="shrink-0 border-t border-sidebar-border p-2">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "Keep sidebar open" : "Collapse sidebar"}
            title={collapsed ? "Keep sidebar open" : "Collapse sidebar"}
            className={`hidden lg:flex h-9 w-full items-center gap-3 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground ${railOnly ? "justify-center px-0" : ""}`}
          >
            {collapsed ? <ChevronsRight className="h-4 w-4 shrink-0" /> : <ChevronsLeft className="h-4 w-4 shrink-0" />}
            {!railOnly && <span>{collapsed ? "Keep open" : "Collapse"}</span>}
          </button>
          <button
            type="button"
            onClick={handleLogout}
            title={railOnly ? "Log out" : undefined}
            className={`flex h-9 w-full items-center gap-3 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive ${railOnly ? "justify-center px-0" : ""}`}
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {!railOnly && <span>Log out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile backdrop (click to close) */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-30 lg:hidden"
          onClick={() => setIsOpen(false)}
        />
      )}
    </>
  );
}
