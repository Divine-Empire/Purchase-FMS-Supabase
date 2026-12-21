"use client"

import { useEffect, useRef, useState } from "react"

// A tab left open across a deploy keeps running the JS bundle it started with. This polls
// /api/version (the live deployment's build id) and compares it with the id this tab's own
// bundle shipped with; when they differ, a newer build has gone out.
const CHECK_INTERVAL_MS = 5 * 60 * 1000
const MY_BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID

async function fetchLatestBuildId(): Promise<string | null> {
  try {
    const res = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" })
    if (!res.ok) return null
    const data = await res.json()
    return data.buildId || null
  } catch {
    return null
  }
}

export function UpdateBanner() {
  const [updateAvailable, setUpdateAvailable] = useState(false)
  const checkingRef = useRef(false)

  useEffect(() => {
    if (!MY_BUILD_ID) return
    const check = async () => {
      if (checkingRef.current) return
      checkingRef.current = true
      const latest = await fetchLatestBuildId()
      checkingRef.current = false
      if (latest && latest !== MY_BUILD_ID) setUpdateAvailable(true)
    }
    check()
    const interval = setInterval(check, CHECK_INTERVAL_MS)
    const onVisibility = () => {
      if (document.visibilityState === "visible") check()
    }
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      clearInterval(interval)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [])

  if (!updateAvailable) return null

  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-[100] flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 border-b border-amber-300 bg-amber-100 px-4 py-2 text-center text-sm font-medium text-amber-900 shadow"
    >
      <span>A new version of this app is available. Please refresh to get the latest updates.</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-md bg-primary px-3 py-1 font-medium text-primary-foreground transition-colors hover:bg-primary/90 cursor-pointer"
      >
        Refresh now
      </button>
    </div>
  )
}
