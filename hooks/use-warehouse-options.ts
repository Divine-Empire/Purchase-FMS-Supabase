"use client";

import { useEffect, useState } from "react";

// Shared across every stage page's "Location" filter (filters indents by
// pfms_indent_generation.warehouseLocation) — fetched once per page load and cached at module
// scope so switching stage pages / tabs doesn't refetch the same small option list repeatedly.
let cachedOptions: string[] | null = null;
let inFlight: Promise<string[]> | null = null;

async function loadWarehouseOptions(): Promise<string[]> {
  if (cachedOptions) return cachedOptions;
  if (!inFlight) {
    inFlight = fetch("/api/dropdowns?section=warehouses")
      .then((res) => res.json())
      .then((json) => {
        const options: string[] = json?.success ? json.data?.warehouseOptions || [] : [];
        cachedOptions = options;
        return options;
      })
      .catch(() => {
        inFlight = null;
        return [];
      });
  }
  return inFlight;
}

export function useWarehouseOptions() {
  const [options, setOptions] = useState<string[]>(cachedOptions || []);

  useEffect(() => {
    if (cachedOptions) {
      setOptions(cachedOptions);
      return;
    }
    let cancelled = false;
    loadWarehouseOptions().then((opts) => {
      if (!cancelled) setOptions(opts);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return options;
}
