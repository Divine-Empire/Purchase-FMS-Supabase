"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import {
  Menu, X, LogOut, LayoutDashboard, ChevronRight
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { STAGES, MASTER_SUB_STAGES, isStageAccessGranted } from "@/lib/constants";
import { SIDEBAR_COUNTS_INVALIDATED_EVENT } from "@/lib/sidebar-events";

export default function Sidebar() {
  const [isOpen, setIsOpen] = useState(false);
  const { pageAccess, fullName, role, records, logout } = useAuth();
  const pathname = usePathname();
  // Auto-expanded whenever a Master sub-page is open (e.g. on a hard refresh landing
  // directly on /stages/master/items), same as SSS/LTO's Master nav group.
  const [masterExpanded, setMasterExpanded] = useState(() => pathname?.startsWith("/stages/master") ?? false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  // True while a counts fetch is in flight — lets an invalidation event skip
  // starting a duplicate request if one is already pending.
  const isFetchingRef = useRef(false);
  // Stamps each fetch so a slower, older request can't overwrite the state
  // with stale counts after a newer one (e.g. from a role/records change)
  // has already completed.
  const latestRequestIdRef = useRef(0);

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
    fetchCounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, records]);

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
      {/* Mobile top bar */}
      <div className="lg:hidden fixed top-0 left-0 right-0 z-40 flex items-center justify-between px-4 py-3 bg-sidebar border-b border-sidebar-border">
        <h1 className="text-lg font-semibold text-sidebar-foreground">
          Purchase Workflow
        </h1>
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="text-sidebar-foreground focus:outline-none"
          aria-label="Toggle menu"
        >
          {isOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
        </button>
      </div>

      {/* Sidebar */}
      <aside
        className={`fixed lg:static top-0 left-0 h-full lg:h-auto w-64 bg-sidebar border-r border-sidebar-border transform transition-transform duration-300 ease-in-out z-40 
        ${isOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
      >
        <div className="p-4 overflow-y-auto h-full scrollbar-hide">
          <div className="hidden lg:block">
            <h1 className="text-xl font-bold text-sidebar-foreground mb-6">
              Purchase Workflow
            </h1>
          </div>

          {/* Dashboard Button */}
          {showDashboard && (
            <Button
              variant={pathname === "/" ? "default" : "ghost"}
              className="w-full justify-start mb-4"
              asChild
              onClick={() => setIsOpen(false)}
            >
              <Link href="/">
                <LayoutDashboard className="w-5 h-5 mr-3" />
                Dashboard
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
                      className="w-full justify-start text-sm transition-colors duration-200"
                      onClick={() => setMasterExpanded((v) => !v)}
                      aria-expanded={masterExpanded}
                    >
                      <Icon className="w-5 h-5 mr-3 flex-shrink-0" />
                      <span className="truncate flex-grow text-left">{stage.name}</span>
                      <ChevronRight
                        className={`w-4 h-4 flex-shrink-0 transition-transform duration-200 ${masterExpanded ? "rotate-90" : ""}`}
                      />
                    </Button>
                    {masterExpanded && (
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
                                  ? "bg-accent text-accent-foreground font-medium"
                                  : "text-sidebar-foreground/80 hover:bg-accent/50 hover:text-accent-foreground"
                              }`}
                            >
                              {subActive && (
                                <span className="absolute -left-[13px] h-1.5 w-1.5 rounded-full bg-primary" />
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

              return (
                <Button
                  key={stage.num}
                  variant={isActive(stagePath) ? "default" : "ghost"}
                  className="w-full justify-start text-sm transition-colors duration-200"
                  asChild
                  onClick={() => setIsOpen(false)}
                >
                  <Link href={stagePath} className="flex items-center w-full">
                    <Icon className="w-5 h-5 mr-3 flex-shrink-0" />
                    <span className="truncate flex-grow text-left">{stage.name}</span>
                    {count > 0 && (
                      <span className={`ml-auto text-[10px] rounded-full px-2 py-0.5 font-bold leading-none min-w-[20px] text-center flex-shrink-0 transition-all ${isActive(stagePath)
                          ? "bg-white text-slate-900 shadow-sm"
                          : "bg-blue-500 text-white shadow-sm"
                        }`}>
                        {count}
                      </span>
                    )}
                  </Link>
                </Button>
              );
            })}
          </div>

          {/* User Info & Logout */}
          <div className="mt-auto pt-6 border-t border-sidebar-border">
            <div className="px-3 py-2 mb-3">
              <p className="text-sm text-sidebar-foreground/80">
                Logged in as:
              </p>
              <p className="font-medium truncate" title={fullName || "User"}>{fullName}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{role}</p>
            </div>
            <Button
              variant="outline"
              className="w-full justify-start text-sm border-sidebar-border hover:bg-destructive hover:text-destructive-foreground transition-colors duration-200"
              onClick={handleLogout}
            >
              <LogOut className="w-4 h-4 mr-2" />
              Logout
            </Button>
          </div>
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
