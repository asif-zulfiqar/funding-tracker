"use client";

// One tab: AI box, search, filters, table and side panel. The filters live in the URL;
// every change loads the matching rows from the server.

import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useRef, useState, useTransition, type FormEvent } from "react";
import { aiSearch, readRecord } from "@/app/actions";
import {
  canSort, columnOf, emptyView, findFilter, hasFilters, isMulti, isTyped, LISTS, MAX_TEXT, NOT_STATED, PAGE_SIZE, parseView, recordOf, viewChips, viewHref, withValues,
  type Column, type Filter, type List, type ListKey, type ListView, type Menus, type OpenList,
} from "@/lib/database/lists";
import { cellText, linkParts, webLinks, type Row } from "@/lib/database/rows";
import { AiBox } from "./ai-box";
import { FilterMenu, type Option } from "./filter-menu";

interface Props {
  view: ListView;
  rows: Row[];
  matches: number;
  menus: Menus;
}

const number = (n: number) => n.toLocaleString("en-US");
const YES_NO: Record<string, string> = { yes: "Yes", no: "No" };
const rowKey = (list: ListKey, row: Row) => { const own = recordOf(list, row); return own ? `${own.list}:${own.id}` : row.name; };
/** Dates and counts start with the newest or highest. */
const DESC_FIRST = ["score", "checked_at", "latest_investment_date", "last_funding_date", "founded_year"];

/** Unknown is shown in grey as "Not stated", never as "No". */
function Value({ text }: { text: string | null }) {
  return !text || text === NOT_STATED ? <span className="text-muted">{NOT_STATED}</span> : <>{text}</>;
}

/** One cell of the table. */
function Cell({ row, column, list }: { row: Row; column: Column; list: List }) {
  const text = cellText(row, column.key);
  if (!text || !list.linked?.includes(column.key)) return <Value text={text} />;
  const urls = webLinks(text);
  if (urls.length === 0) return <span className="[overflow-wrap:anywhere]"><Parts text={text} /></span>;
  // A website is shown by its address; any other link by the name of the column.
  return urls.map((url) => (
    <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="link mr-3 [overflow-wrap:anywhere]" onClick={(e) => e.stopPropagation()}>
      {column.key === "website" ? new URL(url).hostname.replace(/^www\./, "") : column.label}<span className="sr-only"> of {row.name}</span>
    </a>
  ));
}

/** Always shown on "Enrichment"; Invalid only when there is one, so that the numbers add up. */
const STATUSES = ["Valid", "Unsure", "Invalid", "Not found", "Not checked yet"];

/** The number of investors with each email status, whatever else is chosen. A click filters the list. */
function StatusCounts({ view, menus, onChoose }: { view: ListView; menus: Menus; onChoose: (view: ListView) => void }) {
  const options = menus.status ?? [];
  const chosen = view.values.status ?? [];
  const counts = STATUSES.map((value) => ({ value, count: options.find((o) => o.value === value)?.count ?? 0 })).filter((s) => s.value !== "Invalid" || s.count > 0);
  const total = { value: "Total", count: options.reduce((sum, o) => sum + o.count, 0) };
  return (
    <ul aria-label="Email status" className="flex flex-wrap gap-2">
      {[total, ...counts].map((s) => {
        const values = s === total ? [] : [s.value];
        const on = chosen.length === values.length && values.every((v) => chosen.includes(v));
        return (
          <li key={s.value}>
            <button type="button" aria-pressed={on} onClick={() => onChoose(withValues(view, "status", values))} className={`btn ${on ? "btn-primary" : ""}`}>
              {s.value} <strong className="font-semibold tabular-nums">{number(s.count)}</strong>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function ListBrowser({ view: loaded, rows, matches, menus }: Props) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [open, setOpen] = useState<Row | null>(null);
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

  const optionsOf = (f: Filter): Option[] => (menus[f.key] ?? []).map((o) => ({ value: o.value, label: `${f.kind === "yesno" ? YES_NO[o.value] : o.value} (${number(o.count)})` }));
  const menu = (f: Filter) => (
    <FilterMenu key={f.key} label={f.label} options={optionsOf(f)} selected={view.values[f.key] ?? []} onChange={(values) => go(withValues(view, f.key, values))} />
  );
  const applied = viewChips(view);
  const pages = Math.max(1, Math.ceil(matches / PAGE_SIZE));
  const sortBy = (col: Column) =>
    go({ ...view, sort: col.key, desc: view.sort === col.key ? !view.desc : DESC_FIRST.includes(col.key), page: 1 });

  return (
    <>
      {view.list === "enrichment" && <StatusCounts view={view} menus={menus} onChoose={go} />}
      <section aria-label="Search and filters" className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4">
        <AiBox ask={(question) => aiSearch(question, view.list)} example={list.aiExample} onFound={go} />
        <TypedFilters key={typedKey(view)} view={view} onSearch={go} />
        <div className="flex flex-wrap gap-2">
          {findFilter(view.list, "requirements") && (
            <>
              <button type="button" aria-pressed={Boolean(view.values.requirements)} className={`btn ${view.values.requirements ? "btn-primary" : ""}`} onClick={() => go(withValues(view, "requirements", ["yes"]))}>
                Our requirements
              </button>
              <button type="button" aria-pressed={applied.length === 0} className={`btn ${applied.length === 0 ? "btn-primary" : ""}`} onClick={() => go(emptyView(view.list))}>
                {view.list === "all" ? "All records" : view.list === "fit" ? "Whole Fit List" : "All investors"}
              </button>
              <span aria-hidden className="mx-1 hidden w-px bg-line md:block" />
            </>
          )}
          {list.filters.filter(isMulti).map(menu)}
        </div>
        {applied.length > 0 && (
          <ul aria-label="Applied filters" className="flex flex-wrap gap-2">
            {applied.map((chip) => (
              <li key={chip.key}>
                <button type="button" onClick={() => go(chip.without)} className="cursor-pointer rounded-full border border-accent bg-accent-soft px-3 py-1 text-sm hover:line-through" aria-label={`Remove filter ${chip.text}`}>
                  {chip.text} <span aria-hidden>×</span>
                </button>
              </li>
            ))}
            <li><button type="button" className="btn" onClick={() => go(emptyView(view.list))}>Clear all</button></li>
          </ul>
        )}
      </section>

      <section aria-label={list.tab} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p aria-live="polite" className="text-sm">
            {loading ? "Loading…" : <><strong>{number(matches)}</strong> {matches === 1 ? list.one : list.many}</>}
          </p>
          <div className="flex items-center gap-2">
            {view.sort && <button type="button" className="btn" onClick={() => go({ ...view, sort: null, desc: false, page: 1 })}>Default order</button>}
            {/* A plain link: the route answers with a file. */}
            {matches > 0 && <a className="btn" href={viewHref({ ...view, page: 1 }, "/export")} download>Export CSV</a>}
          </div>
        </div>
        <div className={loading ? "opacity-50 transition-opacity" : "transition-opacity"} aria-busy={loading}>
          {rows.length > 0 ? <Table list={list} rows={rows} view={view} onSort={sortBy} onOpen={setOpen} /> : (
            <div className="rounded-lg border border-line bg-surface p-10 text-center">
              <p className="font-medium">{hasFilters(view) ? "Nothing matches these filters." : "This list is empty."}</p>
              <p className="mt-1 text-sm text-muted">{hasFilters(view) ? "Remove a filter above." : `Run npm run ${view.list === "enrichment" ? "import:enrichment" : "refresh:database"} to fill it.`}</p>
            </div>
          )}
        </div>
        {pages > 1 && (
          <nav aria-label="Pages" className="flex items-center justify-center gap-3 text-sm">
            <button type="button" className="btn" disabled={view.page <= 1 || loading} onClick={() => go({ ...view, page: view.page - 1 })}>Previous</button>
            <span>Page {number(view.page)} of {number(pages)}</span>
            <button type="button" className="btn" disabled={view.page >= pages || loading} onClick={() => go({ ...view, page: view.page + 1 })}>Next</button>
          </nav>
        )}
      </section>

      {open && opened && <Panel key={rowKey(loaded.list, open)} {...opened} name={open.name} onClose={() => setOpen(null)} />}
    </>
  );
}

const typedFilters = (view: ListView) => LISTS[view.list].filters.filter(isTyped);
/** Changes when a typed value changes, so the inputs show the values of the URL again. */
const typedKey = (view: ListView) => JSON.stringify([view.q, ...typedFilters(view).map((f) => view.values[f.key] ?? null)]);

/** The search box and the filters that are typed: free text and dates. */
function TypedFilters({ view, onSearch }: { view: ListView; onSearch: (view: ListView) => void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const params = new URLSearchParams(viewHref({ ...view, page: 1 }).split("?")[1] ?? "");
    for (const [key, value] of new FormData(e.currentTarget)) params.set(key, String(value));
    onSearch(parseView(view.list, params)); // drops empty and unusable values
  };
  const { searches } = LISTS[view.list];
  return (
    <form role="search" onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex gap-2">
        <input name="q" type="search" defaultValue={view.q} maxLength={MAX_TEXT} aria-label={searches} placeholder={searches} className="field" />
        <button type="submit" className="btn">Search</button>
      </div>
      {typedFilters(view).length > 0 && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {typedFilters(view).map((f) => (
          <label key={f.key} className="flex flex-col gap-1 text-xs text-muted">
            {f.label}
            <input
              name={f.key}
              defaultValue={view.values[f.key]?.[0] ?? ""}
              {...(f.kind === "date" ? { type: "date" } : { type: "text", maxLength: MAX_TEXT })}
              className="field text-foreground"
            />
          </label>
        ))}
      </div>}
    </form>
  );
}

/** The web links of the row: a cell can hold several. The side panel has them all. */
function Links({ row, list }: { row: Row; list: List }) {
  const links = list.links.flatMap((key) => {
    const urls = webLinks(cellText(row, key));
    return urls.slice(0, 5).map((url, i) => ({ label: urls.length > 1 ? `${columnOf(list, key).label} ${i + 1}` : columnOf(list, key).label, url }));
  });
  if (links.length === 0) return <span className="text-muted">None</span>;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {links.map(({ label, url }) => (
        <a key={url + label} href={url} target="_blank" rel="noopener noreferrer" className="link" onClick={(e) => e.stopPropagation()}>{label}<span className="sr-only"> of {row.name}</span></a>
      ))}
    </span>
  );
}

function Table({ list, rows, view, onSort, onOpen }: { list: List; rows: Row[]; view: ListView; onSort: (col: Column) => void; onOpen: (row: Row) => void }) {
  const shown = list.shown.map((key) => columnOf(list, key));
  const under = (r: Row) => { const text = cellText(r, "emails"); return text ? <span className="line-clamp-2 text-xs text-muted [overflow-wrap:anywhere]"><Parts text={text} /></span> : null; };
  return (
    <>
      <div className="relative hidden overflow-x-auto rounded-lg border border-line bg-surface md:block">
        <table className={`w-full text-left text-sm ${shown.length > 8 ? "min-w-[1450px]" : "min-w-[1150px]"}`}>
          <thead className="border-b border-line text-xs text-muted">
            <tr>
              {[columnOf(list, "name"), ...shown].map((col) => (
                <th key={col.key} scope="col" aria-sort={view.sort === col.key ? (view.desc ? "descending" : "ascending") : undefined} className="px-3 py-2 font-medium whitespace-nowrap">
                  {canSort(list, col.key) ? (
                    <button type="button" onClick={() => onSort(col)} className="cursor-pointer hover:text-foreground">
                      {col.label} <span aria-hidden>{view.sort === col.key ? (view.desc ? "↓" : "↑") : "↕"}</span>
                    </button>
                  ) : col.label}
                </th>
              ))}
              {list.links.length > 0 && <th scope="col" className="px-3 py-2 font-medium">Links</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(view.list, r)} onClick={() => onOpen(r)} className="on-soft-hover cursor-pointer border-b border-line align-top last:border-0 hover:bg-accent-soft">
                <td className="max-w-60 min-w-44 px-3 py-2.5">
                  <button type="button" className="cursor-pointer text-left font-medium [overflow-wrap:anywhere] hover:underline">{r.name}</button>
                  {under(r)}
                </td>
                {shown.map((col) => (
                  <td key={col.key} className="max-w-56 px-3 py-2.5 break-words"><span className="line-clamp-3"><Cell row={r} column={col} list={list} /></span></td>
                ))}
                {list.links.length > 0 && <td className="px-3 py-2.5"><Links row={r} list={list} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col gap-3 md:hidden">
        {rows.map((r) => (
          <li key={rowKey(view.list, r)} onClick={() => onOpen(r)} className="cursor-pointer rounded-lg border border-line bg-surface p-4 text-sm">
            <button type="button" className="text-left text-base font-medium [overflow-wrap:anywhere]">{r.name}</button>
            {under(r)}
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 [&_dt]:text-muted">
              {shown.map((col) => <Fact key={col.key} label={col.label}><span className="line-clamp-3"><Cell row={r} column={col} list={list} /></span></Fact>)}
            </dl>
            {list.links.length > 0 && <div className="mt-3"><Links row={r} list={list} /></div>}
          </li>
        ))}
      </ul>
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <><dt>{label}</dt><dd>{children}</dd></>;
}

/** Every column of the record that has a value, read in full from its own list, then our findings. */
function Panel({ list: key, id, name, onClose }: { list: OpenList; id: number; name: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [row, setRow] = useState<Row | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const list = LISTS[key];
  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => {
    let current = true;
    readRecord(key, id)
      .then((r) => {
        if (!current) return;
        if (r.ok) setRow(r.row);
        else setProblem(r.problem);
      })
      .catch(() => current && setProblem("The server did not answer. Please try again."));
    return () => {
      current = false;
    };
  }, [key, id]);
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && dialog.current?.close()}
      aria-labelledby="panel-title"
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-xl border-l border-line bg-surface text-foreground backdrop:bg-black/40"
    >
      <div className="flex min-h-full flex-col gap-6 p-5 text-sm">
        <div className="flex items-start justify-between gap-4">
          <h2 id="panel-title" className="min-w-0 text-xl font-semibold [overflow-wrap:anywhere]">{name}</h2>
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>Close</button>
        </div>
        {problem && <p role="alert" className="text-bad">{problem}</p>}
        {!row && !problem && <div role="status" className="h-64 animate-pulse rounded-lg bg-accent-soft"><span className="sr-only">Loading…</span></div>}
        {row && <Facts row={row} columns={list.columns} />}
        {row && list.findings.length > 0 && (
          <section className="flex flex-col gap-3 border-t border-line pt-5">
            <h3 className="font-semibold">Our findings</h3>
            {/* Without a row in db_investor_checks nothing is known, and early_deals is empty. */}
            {row.early_deals === null ? <p className="text-muted">We have not checked this one.</p> : <Facts row={row} columns={list.findings} />}
          </section>
        )}
      </div>
    </dialog>
  );
}

function Facts({ row, columns }: { row: Row; columns: readonly Column[] }) {
  return (
    <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted">
      {columns.map((col) => {
        const text = cellText(row, col.key);
        return text === null ? null : <Fact key={col.key} label={col.label}><span className="whitespace-pre-line"><Parts text={text} /></span></Fact>;
      })}
    </dl>
  );
}

/** The text with every web and email address in it as a link. */
function Parts({ text }: { text: string }) {
  return linkParts(text).map((p, i) =>
    p.href === null ? p.text : <a key={i} href={p.href} {...(p.href.startsWith("mailto:") ? {} : { target: "_blank", rel: "noopener noreferrer" })} className="link" onClick={(e) => e.stopPropagation()}>{p.text}</a>,
  );
}
