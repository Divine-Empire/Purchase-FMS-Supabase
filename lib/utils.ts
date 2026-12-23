import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Parses dates from Google Sheets, handling DD/MM/YYYY and other common formats.
 */
export function parseSheetDate(dateStr: string | Date | null | undefined): Date | null {
  if (!dateStr || dateStr === "-" || dateStr === "—" || dateStr === "Invalid Date") return null;
  if (dateStr instanceof Date) return isNaN(dateStr.getTime()) ? null : dateStr;
  
  const normalizedStr = typeof dateStr === 'string' ? dateStr.replace('T', ' ').replace('Z', '').trim() : dateStr;
  if (typeof normalizedStr !== 'string' || !normalizedStr) return null;

  // Try parsing YYYY-MM-DD HH:mm:ss or DD-MM-YYYY HH:mm:ss (also supports / separator)
  const parts = normalizedStr.includes(", ") ? normalizedStr.split(", ") : normalizedStr.split(' ');
  const datePart = parts[0];
  const separator = datePart.includes('-') ? '-' : datePart.includes('/') ? '/' : null;

  if (separator) {
    const dateParts = datePart.split(separator);
    if (dateParts.length === 3) {
      let year = 0, month = 0, day = 0;
      if (dateParts[0].length === 4) {
        // YYYY-MM-DD
        year = parseInt(dateParts[0], 10);
        month = parseInt(dateParts[1], 10) - 1;
        day = parseInt(dateParts[2], 10);
      } else if (dateParts[2].length === 4) {
        // DD-MM-YYYY or DD/MM/YYYY
        day = parseInt(dateParts[0], 10);
        month = parseInt(dateParts[1], 10) - 1;
        year = parseInt(dateParts[2], 10);
      }

      if (year > 0 && !isNaN(month) && !isNaN(day)) {
        let hours = 0, mins = 0, secs = 0;
        if (parts[1]) {
          const timeParts = parts[1].split(':');
          if (timeParts.length >= 2) {
            hours = parseInt(timeParts[0], 10);
            mins = parseInt(timeParts[1], 10);
            if (timeParts[2]) secs = parseFloat(timeParts[2]);

            if (parts[1].toLowerCase().includes("pm") && hours < 12) hours += 12;
            if (parts[1].toLowerCase().includes("am") && hours === 12) hours = 0;
          }
        }
        
        const parsed = new Date(year, month, day, hours, mins, secs);
        if (!isNaN(parsed.getTime())) return parsed;
      }
    }
  }

  // Fallback to standard JS Date parsing
  const d = new Date(dateStr);
  if (!isNaN(d.getTime())) return d;

  return null;
}

/**
 * Formats a date to DD/MM/YYYY for display.
 */
export function formatDate(date?: Date | string | null): string {
  if (!date || date === "-" || date === "—") return "";
  const d = date instanceof Date ? date : parseSheetDate(date);
  if (!d || isNaN(d.getTime())) return typeof date === 'string' ? date : "";
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Formats a date/timestamp to DD-MM-YYYY HH:mm (24-hour format) for display.
 */
export function formatDateTimeDash(date: any): string {
  if (!date || date === "-" || date === "—") return "-";
  const d = date instanceof Date ? date : parseSheetDate(date);
  if (!d || isNaN(d.getTime())) return typeof date === "string" ? date : "-";
  
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  
  const hours = String(d.getHours()).padStart(2, "0");
  const minutes = String(d.getMinutes()).padStart(2, "0");

  return `${dd}-${mm}-${yyyy} ${hours}:${minutes}`;
}
/**
 * Generates a timestamp compatible with FMS sheets (YYYY-MM-DD HH:mm:ss).
 */
export function getFmsTimestamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}
/**
 * Purchaser-based record access check. `records` (on pfms_User) holds a single value —
 * a Purchaser name (e.g. "HARISH") or "ALL" — controlling which purchaser's indents a
 * user may see across the app. Mirrors the existing `pageAccess` pattern (client-side
 * enforcement only, see lib/auth-context.tsx / components/sidebar.tsx).
 *
 * Rules:
 * - ADMIN always sees everything, regardless of their `records` value.
 * - `records` of "ALL" (or unset) sees everything.
 * - A record with no purchaser set (null/empty) is visible ONLY to "ALL"-access users —
 *   it should never silently show to a restricted user just because it has no owner yet.
 * - Otherwise, the record's purchaser must case-insensitively match the user's `records`.
 */
export function canViewPurchaserRecord(
  recordPurchaser: string | null | undefined,
  userRecords: string | null | undefined,
  role: string | null | undefined
): boolean {
  if (role?.toUpperCase() === "ADMIN") return true;

  const access = (userRecords || "ALL").trim().toUpperCase();
  if (access === "ALL") return true;

  const purchaser = recordPurchaser?.trim();
  if (!purchaser) return false;

  return purchaser.toUpperCase() === access;
}

export type IndentSortDirection = "asc" | "desc";

/**
 * Sorts records by their indent number field (`indentNumber` on most stage pages,
 * `indentNo` on a few) using a natural (numeric-aware) comparison, so IN-9 sorts before
 * IN-10, and multi-item batches (IN-123A, IN-123B, IN-123C...) stay grouped together in
 * order. Used as the default ordering across all stage pages, so indent groups stay
 * together regardless of which "Indent Wise Filter" option is active — "asc"/"desc" only
 * flip the direction, they never fall back to unsorted/raw order.
 */
export function sortByIndentNumber<T extends { data?: { indentNumber?: string; indentNo?: string } }>(
  records: T[],
  direction: IndentSortDirection = "asc"
): T[] {
  const getValue = (r: T) => r.data?.indentNumber || r.data?.indentNo || "";
  const sorted = [...records].sort((a, b) =>
    getValue(a).localeCompare(getValue(b), undefined, { numeric: true, sensitivity: "base" })
  );
  return direction === "desc" ? sorted.reverse() : sorted;
}

/**
 * Checks if a warranty expiry date is within one month from today.
 */
export function isWarrantyExpiringSoon(expiryDate: string | Date | null | undefined): boolean {
  if (!expiryDate || expiryDate === "-" || expiryDate === "—") return false;
  try {
    const d = expiryDate instanceof Date ? expiryDate : parseSheetDate(expiryDate);
    if (!d || isNaN(d.getTime())) return false;
    // Same window as pfms_warranty_claim_rows' expiring filter: end date <= today + 30 days.
    const limit = new Date();
    limit.setHours(23, 59, 59, 999);
    limit.setDate(limit.getDate() + 30);
    return d <= limit;
  } catch (e) {
    return false;
  }
}

export interface DurationDHM {
  days: number;
  hours: number;
  minutes: number;
}

/**
 * Breaks a total minute count (as stored in pfms_tat.duration_in_minutes) into
 * a {days, hours, minutes} triple for display/editing in a Days/Hours/Minutes form.
 */
export function minutesToDHM(totalMinutes: number): DurationDHM {
  const total = Math.max(0, Math.round(totalMinutes || 0));
  const days = Math.floor(total / (24 * 60));
  const hours = Math.floor((total % (24 * 60)) / 60);
  const minutes = total % 60;
  return { days, hours, minutes };
}

/**
 * Combines a {days, hours, minutes} triple back into a total minute count,
 * ready to submit to pfms_tat.duration_in_minutes.
 */
export function dhmToMinutes({ days, hours, minutes }: DurationDHM): number {
  return (days || 0) * 24 * 60 + (hours || 0) * 60 + (minutes || 0);
}

/**
 * Formats a total minute count as a short human-readable duration string,
 * e.g. 1500 -> "1d 1h", 90 -> "1h 30m", 45 -> "45m". Omits zero-valued parts;
 * falls back to "0m" when the total is zero.
 */
export function formatDurationShort(totalMinutes: number): string {
  const { days, hours, minutes } = minutesToDHM(totalMinutes);
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0 || parts.length === 0) parts.push(`${minutes}m`);
  return parts.join(" ");
}
