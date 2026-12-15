import { NextRequest, NextResponse } from "next/server";
import { callOtp } from "@/lib/otp-link";

// PO Entry form -> OTP orders still waiting for these items (by item code, name as fallback).
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const r = await callOtp({ query: new URLSearchParams({ codes: searchParams.get("codes") || "", names: searchParams.get("names") || "" }).toString() });
  return r.ok
    ? NextResponse.json({ success: true, data: r.data.data })
    : NextResponse.json({ success: false, error: r.error }, { status: 502 });
}
