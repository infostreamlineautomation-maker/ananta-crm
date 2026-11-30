"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Plus, Search, X } from "lucide-react";
import clsx from "clsx";
import type { ComboboxOption } from "./Combobox";

export function MultiSupplierSelect({
  values,
  onChange,
  options,
  placeholder = "Select suppliers...",
  searchPlaceholder = "Search suppliers...",
  onAddNew,
  addNewLabel = "Add new supplier",
  disabled = false,
}: {
  values: number[];
  onChange: (values: number[]) => void;
  options: ComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  onAddNew?: () => void;
  addNewLabel?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedSet = useMemo(() => new Set(values), [values]);

  const selectedOptions = useMemo(
    () =>
      values.map((id) => {
        const match = options.find((o) => Number(o.value) === id);
        return match || { value: id, label: `Supplier #${id}` };
      }),
    [values, options]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.sublabel?.toLowerCase().includes(q) ||
        o.keywords?.toLowerCase().includes(q)
    );
  }, [options, query]);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  function toggleSupplier(id: number) {
    if (disabled) return;
    if (selectedSet.has(id)) {
      onChange(values.filter((v) => v !== id));
    } else {
      onChange([...values, id]);
    }
  }

  function removeSupplier(id: number) {
    if (disabled) return;
    onChange(values.filter((v) => v !== id));
  }

  return (
    <div className="flex flex-col gap-2" ref={rootRef}>
      <div className="relative">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
          className={clsx(
            "flex h-10 w-full items-center gap-2 rounded-md border border-border bg-white px-3 text-left text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100 disabled:bg-surface-sunken disabled:text-ink-faint",
            values.length === 0 ? "text-ink-faint" : "text-ink"
          )}
        >
          <Search className="h-4 w-4 flex-none text-ink-faint" />
          <span className="min-w-0 flex-1 truncate">
            {values.length === 0
              ? placeholder
              : values.length === 1
              ? selectedOptions[0]?.label
              : `${values.length} suppliers selected`}
          </span>
          {values.length > 0 && (
            <span className="inline-flex items-center justify-center rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-bold text-primary-700 border border-primary-200">
              {values.length}
            </span>
          )}
          <ChevronDown className="h-4 w-4 flex-none text-ink-faint" />
        </button>

        {open && (
          <div className="absolute left-0 right-0 z-50 mt-1.5 rounded-md border border-border bg-surface shadow-[var(--shadow-pop)]">
            <div className="flex items-center gap-2 border-b border-border bg-surface px-3">
              <Search className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setOpen(false);
                    setQuery("");
                  }
                }}
                placeholder={searchPlaceholder}
                className="w-full py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none bg-surface"
              />
              {values.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="text-[11px] font-semibold text-ink-muted hover:text-primary-600 shrink-0 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="max-h-56 overflow-y-auto py-1">
              {filtered.length === 0 && (
                <p className="px-3 py-4 text-center text-[13px] text-ink-faint">No matching suppliers.</p>
              )}
              {filtered.map((o) => {
                const numId = Number(o.value);
                const isSelected = selectedSet.has(numId);
                return (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => toggleSupplier(numId)}
                    className={clsx(
                      "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13.5px] transition-colors cursor-pointer",
                      isSelected ? "bg-primary-50/70 text-primary-900 font-semibold" : "text-ink hover:bg-surface-sunken"
                    )}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={clsx(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                          isSelected
                            ? "border-primary-600 bg-primary-600 text-white"
                            : "border-border-strong bg-white"
                        )}
                      >
                        {isSelected && <Check className="h-3 w-3" strokeWidth={3} />}
                      </span>
                      <span className="min-w-0 truncate">
                        {o.label}
                        {o.sublabel && !o.label.includes(o.sublabel) && (
                          <span className="ml-1.5 text-xs text-ink-faint font-normal">({o.sublabel})</span>
                        )}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between border-t border-border bg-surface-sunken/30 px-2 py-1.5 gap-2">
              {onAddNew ? (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setQuery("");
                    onAddNew();
                  }}
                  className="flex items-center gap-1.5 rounded px-2 py-1 text-[12.5px] font-semibold text-primary-600 hover:bg-primary-50 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {addNewLabel}
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setQuery("");
                }}
                className="rounded px-2.5 py-1 text-xs font-bold text-ink hover:bg-surface-sunken cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>

      {selectedOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {selectedOptions.map((opt) => (
            <span
              key={opt.value}
              className="inline-flex items-center gap-1 rounded-full border border-primary-200 bg-primary-50/70 px-2.5 py-0.5 text-xs font-semibold text-primary-900"
            >
              <span className="max-w-[220px] truncate">{opt.label}</span>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => removeSupplier(Number(opt.value))}
                  className="rounded-full p-0.5 text-primary-600 hover:bg-primary-200/70 hover:text-primary-900 cursor-pointer"
                  title={`Remove ${opt.label}`}
                  aria-label={`Remove ${opt.label}`}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
