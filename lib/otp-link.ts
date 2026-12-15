// Server-only link to OTP (OTP_Supabase /api/pfms-link). PO Entry uses it to show
// which OTP orders are still waiting for an item, and to record which of them a PO
// covers. Same shared secret both ways: PFMS_LINK_KEY (also checked by
// app/api/integrations/otp-status when OTP asks for live indent status).
export async function callOtp(init: { query?: string; body?: unknown }): Promise<{ ok: boolean; data?: any; error?: string }> {
  const baseUrl = process.env.OTP_API_URL;
  const key = process.env.PFMS_LINK_KEY;
  if (!baseUrl || !key) return { ok: false, error: "OTP link is not configured (OTP_API_URL / PFMS_LINK_KEY)" };
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/pfms-link${init.query ? `?${init.query}` : ""}`, {
      method: init.body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", "x-api-key": key },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    const json = await res.json().catch(() => ({}));
    return json.success ? { ok: true, data: json } : { ok: false, error: json.error || `OTP returned HTTP ${res.status}` };
  } catch (err: any) {
    return { ok: false, error: err?.name === "TimeoutError" ? "OTP did not respond in time" : err?.message || "OTP unreachable" };
  }
}
