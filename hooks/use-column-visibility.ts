"use client";

import { useCallback, useState } from "react";

// Per-column show/hide state, persisted to localStorage under `storageKey` so it survives
// a page reload. Columns absent from `defaultHidden` start visible.
export function useColumnVisibility(
  storageKey: string,
  columns: readonly { key: string; label: string }[],
  defaultHidden?: Set<string>
) {
  const defaults = useCallback(
    () => columns.reduce<Record<string, boolean>>((acc, c) => ({ ...acc, [c.key]: !defaultHidden?.has(c.key) }), {}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns]
  );

  const [visible, setVisible] = useState<Record<string, boolean>>(() => {
    const base = defaults();
    if (typeof window === "undefined") return base;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) return { ...base, ...JSON.parse(saved) };
    } catch {}
    return base;
  });

  const persist = useCallback(
    (next: Record<string, boolean>) => {
      setVisible(next);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {}
    },
    [storageKey]
  );

  const toggle = useCallback((key: string) => persist({ ...visible, [key]: !visible[key] }), [visible, persist]);
  const showAll = useCallback(
    () => persist(columns.reduce<Record<string, boolean>>((acc, c) => ({ ...acc, [c.key]: true }), {})),
    [columns, persist]
  );
  // keepKeys: columns that must stay visible even on "Hide All" (e.g. an Actions column).
  const hideAll = useCallback(
    (keepKeys?: Set<string>) =>
      persist(columns.reduce<Record<string, boolean>>((acc, c) => ({ ...acc, [c.key]: !!keepKeys?.has(c.key) }), {})),
    [columns, persist]
  );

  return { visible, toggle, showAll, hideAll };
}
