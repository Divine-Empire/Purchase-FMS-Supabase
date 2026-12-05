"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// /stages/master has no content of its own — it redirects to the default sub-stage.
// See lib/constants.ts MASTER_SUB_STAGES and components/sidebar.tsx for the sub-nav.
export default function MasterIndexPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/stages/master/dropdowns");
  }, [router]);
  return null;
}
