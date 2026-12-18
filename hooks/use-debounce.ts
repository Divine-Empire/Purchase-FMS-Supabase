import { useEffect, useState } from "react";

// Delays reflecting `value` until it's stopped changing for `delayMs` — used so typing in a
// search box doesn't fire a server request on every keystroke.
export function useDebounce<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(handle);
  }, [value, delayMs]);
  return debounced;
}
