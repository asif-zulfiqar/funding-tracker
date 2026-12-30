"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";

export interface Option {
  value: string;
  label: string;
}

const SEARCH_FROM = 12;

/** A button that opens a small window below it. Closes on Escape, or on a click or focus outside. */
function DropDown({ label, active, children }: { label: string; active: number; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [alignRight, setAlignRight] = useState(false);

  useEffect(() => {
    const onEvent = (e: Event) => {
      const menu = ref.current;
      if (!menu?.open) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        menu.querySelector("summary")?.focus();
      } else if (menu.contains(e.target as Node)) return;
      menu.open = false;
    };
    const events = ["pointerdown", "keydown", "focusin"];
    for (const name of events) document.addEventListener(name, onEvent);
    return () => {
      for (const name of events) document.removeEventListener(name, onEvent);
    };
  }, []);

  // Near the right edge it opens to the left. On small screens it sits at the bottom.
  const place = () => {
    const menu = ref.current;
    if (menu?.open) setAlignRight(menu.getBoundingClientRect().left + 260 > document.documentElement.clientWidth);
  };

  return (
    <details ref={ref} onToggle={place} className="relative flex-none">
      <summary className={`filter ${active > 0 ? "on" : ""}`}>
        {label}{active > 0 && ` (${active})`}<Icon name="down" />
      </summary>
      <div className="menu" style={alignRight ? { right: 0 } : { left: 0 }}>{children}</div>
    </details>
  );
}

/** Checkboxes for the values of one filter. */
export function FilterMenu({ label, options, selected, onChange }: { label: string; options: Option[]; selected: string[]; onChange: (values: string[]) => void }) {
  const [find, setFind] = useState("");
  const wanted = find.trim().toLowerCase();
  // A selected value that is not in the list (an old link) can still be unticked.
  const all = [...options, ...selected.filter((s) => !options.some((o) => o.value === s)).map((s) => ({ value: s, label: s }))];
  const shown = wanted ? all.filter((o) => o.label.toLowerCase().includes(wanted)) : all;
  const toggle = (value: string) => onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  return (
    <DropDown label={label} active={selected.length}>
      {options.length > SEARCH_FROM && (
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} aria-label={`Find in ${label}`} placeholder="Find…" className="field mb-1 flex-none" />
      )}
      {shown.map((o) => (
        <label key={o.value} className="option">
          <input type="checkbox" checked={selected.includes(o.value)} onChange={() => toggle(o.value)} />
          {o.label}
        </label>
      ))}
      {/* Without values the menu was never filled; that says nothing about the records. */}
      {options.length === 0 && <p className="px-2 py-1.5 text-muted">Filters are not ready yet</p>}
      {options.length > 0 && shown.length === 0 && <p className="px-2 py-1.5 text-muted">Nothing found</p>}
    </DropDown>
  );
}

/** One filter that is typed: words or a date. */
export function TypedFilter({ label, type, maxLength, value, onChange }: { label: string; type: "text" | "date"; maxLength?: number; value: string; onChange: (value: string) => void }) {
  return (
    <DropDown label={label} active={value ? 1 : 0}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onChange(String(new FormData(e.currentTarget).get("value") ?? ""));
          const menu = e.currentTarget.closest("details")!;
          menu.querySelector("summary")?.focus();
          menu.open = false;
        }}
        className="grid gap-2 p-1.5"
      >
        <label className="grid gap-1.5">
          {label}
          <input key={value} name="value" type={type} maxLength={maxLength} defaultValue={value} className="field" />
        </label>
        <button type="submit" className="btn btn-primary">Apply</button>
      </form>
    </DropDown>
  );
}
