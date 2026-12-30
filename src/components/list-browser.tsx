"use client";

// One list: status bar (Enrichment), search or AI, filters, table, pages and side panel. The
// filters live in the URL; every change loads the matching rows from the server.

import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { aiSearch } from "@/app/actions";
import {
  cleanValue, columnOf, emptyView, findFilter, hasFilters, isMulti, LISTS, MAX_TEXT, PAGE_SIZE, parseView, recordOf, viewChips, viewHref, withValues,
  type Column, type Filter, type ListView, type Menus,
} from "@/lib/database/lists";
import { cellText, type Row } from "@/lib/database/rows";
import { FilterMenu, TypedFilter } from "./filter-menu";
import { FindBox } from "./find-box";
import { Icon } from "./icons";
import { ListTable, rowKey } from "./list-table";
import { RecordPanel } from "./record-panel";
import { Header, number } from "./shell";
import { StatusMeter } from "./status-meter";

interface Props {
  view: ListView;
  rows: Row[];
  matches: number;
  menus: Menus;
}

const YES_NO: Record<string, string> = { yes: "Yes", no: "No" };
/** Dates and counts start with the newest or highest. */
const DESC_FIRST = ["score", "checked_at", "latest_investment_date", "last_funding_date", "founded_year"];

export function ListBrowser({ view: loaded, rows, matches, menus }: Props) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [open, setOpen] = useState<Row | null>(null);
  const [more, setMore] = useState(false);
  const tools = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLDivElement>(null);
  // The chosen filters show at once, so several can be ticked while the rows still load.
  const [view, setView] = useOptimistic(loaded);
  const list = LISTS[view.list];
  const opened = open && recordOf(loaded.list, open);
  const go = (next: ListView | string) =>
    startLoading(() => {
      const href = typeof next === "string" ? next : viewHref(next);
      setView(parseView(loaded.list, new URLSearchParams(href.split("?")[1] ?? "")));
      router.push(href, { scroll: false });
    });

  // Other rows start at the top.
  const address = viewHref(loaded);
  useEffect(() => {
    if (table.current) table.current.scrollTop = 0;
  }, [address]);

  const choose = (key: string, values: string[]) => go(withValues(view, key, values));
  const optionsOf = (f: Filter) => (menus[f.key] ?? []).map((o) => ({ value: o.value, label: `${f.kind === "yesno" ? YES_NO[o.value] : o.value} (${number(o.count)})` }));
  const control = (f: Filter) => {
    const selected = view.values[f.key] ?? [];
    if (isMulti(f)) return <FilterMenu key={f.key} label={f.label} options={optionsOf(f)} selected={selected} onChange={(values) => choose(f.key, values)} />;
    if (f.kind === "flag") {
      const on = selected.length > 0;
      return <button key={f.key} type="button" aria-pressed={on} className={`filter ${on ? "on" : ""}`} onClick={() => choose(f.key, on ? [] : ["yes"])}>{f.label}</button>;
    }
    return (
      <TypedFilter
        key={f.key} label={f.label} value={selected[0] ?? ""}
        {...(f.kind === "date" ? { type: "date" } : { type: "text", maxLength: MAX_TEXT })}
        onChange={(text) => { const value = cleanValue(f, text); choose(f.key, value === null ? [] : [value]); }}
      />
    );
  };
  const others = list.filters.filter((f) => !list.main.includes(f.key));
  const active = others.filter((f) => view.values[f.key]).length;

  const chips = viewChips(view);
  // The button that was pressed disappears: keep the keyboard here.
  const goFromChip = (next: ListView) => {
    tools.current?.focus();
    go(next);
  };
  const statuses = Object.fromEntries((menus.status ?? []).map((o) => [o.value, o.count]));
  const chosenStatuses = view.values.status ?? [];
  const sortBy = (col: Column) => go({ ...view, sort: col.key, desc: view.sort === col.key ? !view.desc : DESC_FIRST.includes(col.key), page: 1 });
  const first = (loaded.page - 1) * PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(matches / PAGE_SIZE));

  return (
    <>
      <Header title={list.tab} count={matches}>
        {/* A plain link: the route answers with a file. */}
        {matches > 0 && <a className="btn" href={viewHref({ ...view, page: 1 }, "/export")} download><Icon name="download" /><span className="text">Export CSV</span></a>}
      </Header>
      {view.list === "enrichment" && Object.keys(statuses).length > 0 && (
        <StatusMeter counts={statuses} action={{ chosen: chosenStatuses, onChoose: (s) => choose("status", chosenStatuses.length === 1 && chosenStatuses[0] === s ? [] : [s]) }} />
      )}

      <div ref={tools} tabIndex={-1} role="group" aria-label="Search and filters" className="tools">
        <FindBox
          q={view.q} maxText={MAX_TEXT} searches={list.searches} onSearch={(text) => go(parseView(view.list, new URLSearchParams(viewHref({ ...view, q: text, page: 1 }).split("?")[1])))}
          example={list.aiExample} ask={(question) => aiSearch(question, view.list)} onFound={go}
        />
        <div className={`filters ${more ? "all" : ""}`}>
          {list.main.flatMap((key) => { const f = findFilter(view.list, key); return f ? [control(f)] : []; })}
          {others.length > 0 && (
            <button type="button" aria-expanded={more} className="filter" onClick={() => setMore(!more)}>
              {more ? "Fewer filters" : "More filters"}{active > 0 && ` (${active})`}<Icon name={more ? "up" : "down"} />
            </button>
          )}
          {more && others.map(control)}
        </div>
        {(chips.length > 0 || view.sort) && (
          <ul aria-label="Active filters" className="chips">
            {chips.map((chip) => (
              <li key={chip.key}><button type="button" onClick={() => goFromChip(chip.without)} aria-label={`Remove filter ${chip.text}`}>{chip.text}<span aria-hidden>×</span></button></li>
            ))}
            {view.sort && (
              <li><button type="button" onClick={() => goFromChip({ ...view, sort: null, desc: false, page: 1 })} aria-label="Back to the default order">Order: {list.heads?.[view.sort] ?? columnOf(list, view.sort).label} {view.desc ? "↓" : "↑"}<span aria-hidden>×</span></button></li>
            )}
            {chips.length > 0 && <li><button type="button" className="plain" onClick={() => goFromChip(emptyView(view.list))}>Clear all</button></li>}
          </ul>
        )}
      </div>

      {/* Focusable, so the arrow keys scroll it. */}
      <div ref={table} tabIndex={0} role="region" aria-label={list.tab} aria-busy={loading} className={`grid-wrap ${rows.length > 0 ? "" : "flex"}`}>
        {rows.length > 0 ? (
          <ListTable list={list} view={view} rows={rows} open={open && rowKey(loaded.list, open)} onSort={sortBy} onOpen={setOpen} />
        ) : (
          <div className="state">
            <p className="title">{hasFilters(loaded) ? "Nothing matches these filters" : "This list is empty"}</p>
            <p>{hasFilters(loaded) ? "Remove a filter above, or clear all of them." : `Run npm run ${view.list === "enrichment" ? "import:enrichment" : "refresh:database"} to fill it.`}</p>
            {hasFilters(loaded) && <button type="button" className="btn" onClick={() => goFromChip(emptyView(view.list))}>Clear all filters</button>}
          </div>
        )}
      </div>
      <div className="foot">
        <span role="status">{loading ? "Loading…" : rows.length === 0 ? `0 ${list.many}` : <>{number(first + 1)} to {number(first + rows.length)} of {number(matches)}<span className="sr-only"> {matches === 1 ? list.one : list.many}</span></>}</span>
        <nav aria-label="Pages">
          <button type="button" className="btn" disabled={view.page <= 1 || loading} onClick={() => go({ ...view, page: view.page - 1 })}>Previous</button>
          <button type="button" className="btn" disabled={view.page >= pages || loading} onClick={() => go({ ...view, page: view.page + 1 })}>Next</button>
        </nav>
      </div>

      {open && opened && (
        <RecordPanel key={rowKey(loaded.list, open)} {...opened} name={open.name} emails={cellText(open, "emails")} onClose={() => setOpen((now) => (now === open ? null : now))} />
      )}
    </>
  );
}
