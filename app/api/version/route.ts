import { NextResponse } from "next/server"

// Build id of the deployment currently live (inlined at build time). UpdateBanner polls this.
export const dynamic = "force-dynamic"

export async function GET() {
  return NextResponse.json(
    { buildId: process.env.NEXT_PUBLIC_BUILD_ID || null },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  )
}
