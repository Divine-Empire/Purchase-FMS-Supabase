"use client";

import { useAuth } from "@/lib/auth-context";
import Sidebar from "@/components/sidebar";
import GlobalNav from "@/components/global-nav";
import Footer from "@/components/footer";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { STAGES, isStageAccessGranted } from "@/lib/constants";

export default function LayoutWrapper({ children }: { children: React.ReactNode }) {
    const { isAuthenticated, isLoading, pageAccess, role } = useAuth();
    const pathname = usePathname();
    const router = useRouter();
    const [sidebarOpen, setSidebarOpen] = useState(false);

    useEffect(() => {
        if (isLoading) return;

        // 1. Auth Check
        if (!isAuthenticated && pathname !== "/login") {
            router.push("/login");
            return;
        } else if (isAuthenticated && pathname === "/login") {
            router.push("/");
            return;
        }

        // 2. Access Control Check
        if (isAuthenticated && pathname.startsWith("/stages/")) {
            const currentStage = STAGES.find(s => pathname.startsWith(`/stages/${s.slug}`));

            // If we found a matching stage definition
            if (currentStage) {
                const hasAccess = isStageAccessGranted(currentStage.name, pageAccess, role);

                if (!hasAccess) {
                    console.warn(`Access denied to ${currentStage.name}. Redirecting to dashboard.`);
                    router.push("/");
                }
            }
        }
    }, [isLoading, isAuthenticated, pathname, router, pageAccess, role]);

    if (isLoading) {
        return (
            <div className="flex items-center justify-center h-screen bg-background">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
        );
    }

    // specific routing for login page
    if (pathname === "/login") {
        if (isAuthenticated) return null; // Wait for redirect
        return <>{children}</>;
    }

    if (!isAuthenticated) return null;

    return (
        <div className="flex h-screen bg-background overflow-hidden">
            <Sidebar isOpen={sidebarOpen} setIsOpen={setSidebarOpen} />
            <div className="flex flex-col flex-1 min-w-0">
                <GlobalNav onOpenSidebar={() => setSidebarOpen(true)} />
                <main className="flex-1 overflow-auto">
                    {children}
                </main>
                <Footer />
            </div>
        </div>
    );
}
