"use client";

import React, { useState, useEffect, useRef } from "react";
import { Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { CatalogItemOption, searchCatalogItems } from "@/lib/indent-dropdowns";

// Defined at module scope so its identity stays stable across parent form re-renders
// (prevents Popover/Command unmount+remount lag on every keystroke).
export function Combobox({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder,
  disabled,
}: {
  options: string[];
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  searchPlaceholder: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn("w-full justify-between font-normal", !value && "text-muted-foreground")}
          disabled={disabled}
        >
          <span className="truncate">{value || placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0">
        <Command>
          <CommandInput placeholder={searchPlaceholder} />
          {/* shortcut: stopPropagation keeps mouse-wheel scroll working — Radix Dialog's body
              scroll-lock otherwise intercepts wheel events before they reach this Popover's
              portal content, since it renders outside the Dialog's own DOM subtree. */}
          <CommandList
            className="max-h-[250px] overflow-y-auto"
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            <CommandEmpty>
              <div className="py-3 px-4 text-xs text-slate-500">
                No matching option. Ask an admin to add it under Master &rarr; Items first.
              </div>
            </CommandEmpty>
            <CommandGroup>
              {options.map((option) => (
                <CommandItem
                  key={option}
                  value={option}
                  onSelect={() => {
                    onChange(option);
                    setOpen(false);
                  }}
                >
                  <Check className={cn("mr-2 h-4 w-4 shrink-0", value === option ? "opacity-100" : "opacity-0")} />
                  <span className="truncate">{option}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// Server-searched item picker (max 100 rows per query, 300ms debounce, 2-min TTL cache,
// stale-request guard) — mirrors LTO's ItemSearchMenu pattern so modals never download
// the full 5k+ item catalog.
export function ItemSearchCombobox({
  category,
  value,
  onSelect,
  placeholder,
  searchPlaceholder = "Search item name or code...",
  disabled,
}: {
  category?: string;
  value: string;
  onSelect: (item: CatalogItemOption) => void;
  placeholder: string;
  searchPlaceholder?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<CatalogItemOption[]>([]);
  const [loading, setLoading] = useState(false);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!open || disabled) return;
    const reqId = ++requestIdRef.current;
    setLoading(true);
    const delay = query.trim() ? 300 : 0;
    const timer = setTimeout(() => {
      searchCatalogItems(query, category, 100)
        .then((rows) => {
          if (reqId !== requestIdRef.current) return;
          setItems(rows);
        })
        .finally(() => {
          if (reqId === requestIdRef.current) setLoading(false);
        });
    }, delay);
    return () => clearTimeout(timer);
  }, [open, query, category, disabled]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn("w-full justify-between font-normal", !value && "text-muted-foreground")}
          disabled={disabled}
        >
          <span className="truncate">{value || placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={searchPlaceholder}
            value={query}
            onValueChange={setQuery}
          />
          {/* shortcut: stopPropagation keeps mouse-wheel scroll working inside Radix Dialogs. */}
          <CommandList
            className="max-h-[250px] overflow-y-auto"
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            {loading && items.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-4 px-4 text-xs text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Searching...
              </div>
            ) : items.length === 0 ? (
              <CommandEmpty>
                <div className="py-3 px-4 text-xs text-slate-500">
                  No matching item. Ask an admin to add it under Master &rarr; Items first.
                </div>
              </CommandEmpty>
            ) : (
              <CommandGroup>
                {items.map((item) => (
                  <CommandItem
                    key={`${item.itemName}|${item.itemCode}`}
                    value={item.itemName}
                    onSelect={() => {
                      onSelect(item);
                      setOpen(false);
                      setQuery("");
                    }}
                  >
                    <Check
                      className={cn(
                        "mr-2 h-4 w-4 shrink-0",
                        value === item.itemName ? "opacity-100" : "opacity-0"
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{item.itemName}</span>
                      {item.itemCode && (
                        <span className="block text-[10px] font-mono text-slate-500">{item.itemCode}</span>
                      )}
                    </span>
                  </CommandItem>
                ))}
                {loading && (
                  <div className="py-1.5 px-3 text-[10px] text-slate-400">Updating...</div>
                )}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
