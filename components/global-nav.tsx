"use client";

import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { STAGES } from "@/lib/constants";
import { Menu } from "lucide-react";

function currentStageName(pathname: string | null): string {
  if (!pathname || pathname === "/") return "Dashboard";
  const stage = STAGES.find((s) => pathname.startsWith(`/stages/${s.slug}`));
  return stage?.name ?? "Purchase Workflow";
}

function initials(name: string | null | undefined): string {
  if (!name) return "U";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "U";
}

// Topbar shown above every stage page — mirrors LTO's MainNav (active stage name on the
// left, logged-in user on the right). Sidebar already owns its own header/footer; on
// mobile it only renders inside its own slide-in overlay (see sidebar.tsx), so the
// hamburger that opens it lives here, right next to the stage name, as the single header.
export default function GlobalNav({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const pathname = usePathname();
  const { fullName, role } = useAuth();

  return (
    <header
      className="h-14 shrink-0 flex items-center justify-between px-4 sm:px-6 bg-sidebar border-b border-sidebar-border shadow-[inset_0_2px_0_0_var(--sidebar-lime)]"
      style={{ fontFamily: "var(--font-inter)" }}
    >
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenSidebar}
          className="lg:hidden text-sidebar-foreground shrink-0"
          aria-label="Open menu"
        >
          <Menu className="w-6 h-6" />
        </button>
        <h1 className="text-lg sm:text-xl font-bold text-sidebar-foreground truncate">
          {currentStageName(pathname)}
        </h1>
      </div>
      <div className="flex items-center gap-2.5 shrink-0">
        <div className="h-8 w-8 rounded-full bg-sidebar-primary text-sidebar-primary-foreground flex items-center justify-center text-xs font-bold shrink-0">
          {initials(fullName)}
        </div>
        <div className="hidden sm:block leading-tight">
          <p className="text-sm font-medium text-sidebar-foreground truncate max-w-[160px]">{fullName || "User"}</p>
          <p className="text-xs text-muted-foreground">{role}</p>
        </div>
      </div>
    </header>
  );
}
