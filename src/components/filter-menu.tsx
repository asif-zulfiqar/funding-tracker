"use client";

import { useEffect, useRef, useState } from "react";

export interface Option {
  value: string;
  label: string;
}

const SEARCH_FROM = 12;

/** A drop-down of checkboxes for one filter. Closes on Escape or a click outside. */
export function FilterMenu({ label, options, selected, onChange }: { label: string; options: Option[]; selected: string[]; onChange: (values: string[]) => void }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [find, setFind] = useState("");
  const [alignRight, setAlignRight] = useState(false);

  useEffect(() => {
    const close = (e: Event) => {
      const menu = ref.current;
      if (!menu?.open) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        menu.querySelector("summary")?.focus();
      } else if (menu.contains(e.target as Node)) return;
      menu.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  // Near the right edge the list opens to the left. On small screens it sits at the bottom.
  const place = () => {
    const menu = ref.current;
    if (menu?.open) setAlignRight(menu.getBoundingClientRect().left + 260 > document.documentElement.clientWidth);
  };

  const wanted = find.trim().toLowerCase();
  // A selected value that is not in the list (an old link) can still be unticked.
  const all = [...options, ...selected.filter((s) => !options.some((o) => o.value === s)).map((s) => ({ value: s, label: s }))];
  const shown = wanted ? all.filter((o) => o.label.toLowerCase().includes(wanted)) : all;
  const toggle = (value: string) => onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);

  return (
    <details ref={ref} onToggle={place} className="relative">
      <summary className={`btn list-none [&::-webkit-details-marker]:hidden ${selected.length > 0 ? "border-accent bg-accent-soft" : ""}`}>
        {label}{selected.length > 0 && ` (${selected.length})`} <span aria-hidden>▾</span>
      </summary>
      <div className={`fixed inset-x-4 bottom-4 z-20 flex max-h-72 flex-col overflow-y-auto rounded-md border border-line bg-surface p-2 shadow-lg md:absolute md:inset-x-auto md:bottom-auto md:mt-1 md:w-60 ${alignRight ? "md:right-0" : "md:left-0"}`}>
        {options.length > SEARCH_FROM && (
          <input type="search" value={find} onChange={(e) => setFind(e.target.value)} aria-label={`Find in ${label}`} placeholder="Find…" className="field mb-1" />
        )}
        {shown.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent-soft">
            <input type="checkbox" checked={selected.includes(o.value)} onChange={() => toggle(o.value)} className="accent-accent" />
            {o.label}
          </label>
        ))}
        {shown.length === 0 && <p className="px-2 py-1.5 text-sm text-muted">Nothing found</p>}
      </div>
    </details>
  );
}
