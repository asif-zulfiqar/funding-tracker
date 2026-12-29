"use client";

// One master list: AI box, search, filters, table and side panel. The filters live in the URL;
// every change loads the matching rows from the server.

import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useRef, useState, useTransition, type FormEvent } from "react";
import { masterRecord } from "@/app/actions";
import type { Option } from "@/lib/investors/filters";
import {
  canSort, emptyView, findFilter, hasFilters, isMulti, isTyped, linkColumns, LISTS, masterChips, masterHref, MAX_TEXT, PAGE_SIZE, parseMaster, recordOf, withValues,
  type Column, type Filter, type List, type ListKey, type MasterView, type Menus, type RecordList,
} from "@/lib/master/lists";
import { cellText, linkParts, type MasterRow } from "@/lib/master/rows";
import { AiBox } from "./ai-box";
import { FilterMenu } from "./filter-menu";
import { Value } from "./investor-table";

interface Props {
  view: MasterView;
  rows: MasterRow[];
  matches: number;
  menus: Menus;
}

const number = (n: number) => n.toLocaleString("en-US");
const YES_NO: Option[] = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];
const rowKey = (list: ListKey, row: MasterRow) => { const own = recordOf(list, row); return own ? `${own.list}:${own.id}` : row.name; };
const columnOf = (list: List, key: string) => list.columns.find((col) => col.key === key) as Column;

export function MasterBrowser({ view: loaded, rows, matches, menus }: Props) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [open, setOpen] = useState<MasterRow | null>(null);
  // The chosen filters show at once, so several can be ticked while the rows still load.
  const [view, setView] = useOptimistic(loaded);
  const list = LISTS[view.list];
  const inFirstRow = (f: Filter) => !list.firstRow || list.firstRow.includes(f.key);
  const opened = open && recordOf(loaded.list, open);
  const go = (next: MasterView | string) =>
    startLoading(() => {
      const href = typeof next === "string" ? next : masterHref(next);
      setView(parseMaster(loaded.list, new URLSearchParams(href.split("?")[1] ?? "")));
      router.push(href, { scroll: false });
    });

  const optionsOf = (f: Filter): Option[] =>
    f.kind === "menu" ? (menus[f.key] ?? []).map((o) => ({ value: o.value, label: `${o.value} (${number(o.count)})` })) : YES_NO;
  const menu = (f: Filter) => (
    <FilterMenu key={f.key} label={f.label} options={optionsOf(f)} selected={view.values[f.key] ?? []} onChange={(values) => go(withValues(view, f.key, values))} />
  );
  const applied = masterChips(view);
  const pages = Math.max(1, Math.ceil(matches / PAGE_SIZE));
  const sortBy = (col: Column) =>
    go({ ...view, sort: col.key, desc: view.sort === col.key ? !view.desc : col.kind === "usd" || col.kind === "number" || col.key === "latest_date", page: 1 });

  return (
    <>
      <section aria-label="Search and filters" className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4">
        <AiBox tab={view.list} example={list.aiExample} onFound={go} />
        <TypedFilters key={typedKey(view)} view={view} onSearch={go} />
        <div className="flex flex-wrap gap-2">
          {findFilter(view.list, "requirements") && (
            <>
              <button type="button" aria-pressed={Boolean(view.values.requirements)} className={`btn ${view.values.requirements ? "btn-primary" : ""}`} onClick={() => go(withValues(view, "requirements", ["yes"]))}>
                Our requirements
              </button>
              <button type="button" aria-pressed={applied.length === 0} className={`btn ${applied.length === 0 ? "btn-primary" : ""}`} onClick={() => go(emptyView(view.list))}>
                {view.list === "all" ? "All records" : "All investors"}
              </button>
              <span aria-hidden className="mx-1 hidden w-px bg-line md:block" />
            </>
          )}
          {(list.firstRow?.flatMap((key) => findFilter(view.list, key) ?? []) ?? list.filters.filter(isMulti)).map(menu)}
        </div>
        {list.firstRow && (
          <div className="flex flex-wrap items-center gap-2">
            {list.filters.filter((f) => isMulti(f) && !inFirstRow(f)).map(menu)}
            {/* Sent with the search box: Enter or its button. */}
            {typedFilters(view).map((f) => (
              <input key={`${f.key}:${view.values[f.key]?.[0] ?? ""}`} form={FORM_ID} name={f.key} type="text" maxLength={MAX_TEXT} defaultValue={view.values[f.key]?.[0] ?? ""} aria-label={f.label} placeholder={`${f.label}, then Enter`} className="field md:w-48" />
            ))}
          </div>
        )}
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
            {matches > 0 && <a className="btn" href={masterHref({ ...view, page: 1 }, "/export")} download>Export CSV</a>}
          </div>
        </div>
        <div className={loading ? "opacity-50 transition-opacity" : "transition-opacity"} aria-busy={loading}>
          {rows.length > 0 ? <Table list={list} rows={rows} view={view} onSort={sortBy} onOpen={setOpen} /> : (
            <div className="rounded-lg border border-line bg-surface p-10 text-center">
              <p className="font-medium">{hasFilters(view) ? "Nothing matches these filters." : "This list is empty."}</p>
              <p className="mt-1 text-sm text-muted">{hasFilters(view) ? "Remove a filter above." : "Run npm run import:master to fill it."}</p>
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

      {open && opened && <Panel key={rowKey(loaded.list, open)} {...opened} name={open.name} loaded={loaded.list === "all" ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

const FORM_ID = "typed-filters";
const typedFilters = (view: MasterView) => LISTS[view.list].filters.filter(isTyped);
/** Changes when a typed value changes, so the inputs show the values of the URL again. */
const typedKey = (view: MasterView) => JSON.stringify([view.q, ...typedFilters(view).map((f) => view.values[f.key] ?? null)]);

/** The search box and the filters that are typed: free text, dates and amounts. */
function TypedFilters({ view, onSearch }: { view: MasterView; onSearch: (view: MasterView) => void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const params = new URLSearchParams(masterHref({ ...view, page: 1 }).split("?")[1] ?? "");
    for (const [key, value] of new FormData(e.currentTarget)) params.set(key, String(value));
    onSearch(parseMaster(view.list, params)); // drops empty and unusable values
  };
  const { searches, firstRow } = LISTS[view.list];
  return (
    <form id={FORM_ID} role="search" onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex gap-2">
        <input name="q" type="search" defaultValue={view.q} maxLength={MAX_TEXT} aria-label={searches} placeholder={searches} className="field" />
        <button type="submit" className="btn">Search</button>
      </div>
      {!firstRow && typedFilters(view).length > 0 && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {typedFilters(view).map((f) => (
          <label key={f.key} className="flex flex-col gap-1 text-xs text-muted">
            {f.label}
            <input
              name={f.key}
              defaultValue={view.values[f.key]?.[0] ?? ""}
              {...(f.kind === "date" ? { type: "date" } : f.kind === "amount" ? { type: "number", min: 0, step: "any" } : { type: "text", maxLength: MAX_TEXT })}
              className="field text-foreground"
            />
          </label>
        ))}
      </div>}
    </form>
  );
}

function Links({ row, list }: { row: MasterRow; list: List }) {
  const links = linkColumns(list).flatMap((col) => {
    const url = linkParts(cellText(row, col) ?? "", "url", col.bare)[0]?.href;
    return url ? [{ label: col.label, url }] : [];
  });
  if (links.length === 0) return <span className="text-muted">None</span>;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {links.map(({ label, url }) => (
        <a key={label} href={url} target="_blank" rel="noopener noreferrer" className="link" onClick={(e) => e.stopPropagation()}>{label}<span className="sr-only"> of {row.name}</span></a>
      ))}
    </span>
  );
}

function Table({ list, rows, view, onSort, onOpen }: { list: List; rows: MasterRow[]; view: MasterView; onSort: (col: Column) => void; onOpen: (row: MasterRow) => void }) {
  const shown = list.shown.map((key) => columnOf(list, key));
  const under = (r: MasterRow) => { const text = r[list.under]; return text ? <span className="line-clamp-2 text-xs text-muted">{text}</span> : null; };
  return (
    <>
      <div className="relative hidden overflow-x-auto rounded-lg border border-line bg-surface md:block">
        <table className={`w-full text-left text-sm ${shown.length > 9 ? "min-w-[1450px]" : "min-w-[1150px]"}`}>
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
              <th scope="col" className="px-3 py-2 font-medium">Links</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(view.list, r)} onClick={() => onOpen(r)} className="on-soft-hover cursor-pointer border-b border-line align-top last:border-0 hover:bg-accent-soft">
                <td className="max-w-60 px-3 py-2.5">
                  <button type="button" className="cursor-pointer text-left font-medium [overflow-wrap:anywhere] hover:underline">{r.name}</button>
                  {under(r)}
                </td>
                {shown.map((col) => (
                  <td key={col.key} className={`max-w-56 px-3 py-2.5 ${col.kind ? "tabular-nums" : ""}`}><span className="line-clamp-3"><Value text={cellText(r, col)} /></span></td>
                ))}
                <td className="px-3 py-2.5"><Links row={r} list={list} /></td>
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
              {shown.map((col) => <Fact key={col.key} label={col.label}><span className="line-clamp-3"><Value text={cellText(r, col)} /></span></Fact>)}
            </dl>
            <div className="mt-3"><Links row={r} list={list} /></div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <><dt>{label}</dt><dd>{children}</dd></>;
}

/** Every column of the record that has a value. loaded null: the row is read from its own list first. */
function Panel({ list: key, id, name, loaded, onClose }: { list: RecordList; id: number; name: string; loaded: MasterRow | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [row, setRow] = useState(loaded);
  const [problem, setProblem] = useState<string | null>(null);
  const list = LISTS[key];
  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => {
    if (loaded) return;
    let current = true;
    masterRecord(key, id)
      .then((r) => {
        if (!current) return;
        if (r.ok) setRow(r.row);
        else setProblem(r.problem);
      })
      .catch(() => current && setProblem("The server did not answer. Please try again."));
    return () => {
      current = false;
    };
  }, [key, id, loaded]);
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
        {row && <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted">
          {list.columns.filter((col) => col.key !== "name").map((col) => {
            const text = cellText(row, col);
            if (text === null) return null;
            return <Fact key={col.key} label={col.label}>{col.kind === "url" || col.kind === "email" ? <Parts text={text} kind={col.kind} bare={col.bare} /> : <span className="whitespace-pre-line">{text}</span>}</Fact>;
          })}
        </dl>}
      </div>
    </dialog>
  );
}

function Parts({ text, kind, bare }: { text: string; kind: "url" | "email"; bare?: boolean }) {
  return (
    <span className="flex flex-col gap-1">
      {linkParts(text, kind, bare).map((p, i) =>
        p.href === null ? <span key={i}>{p.text}</span> : <a key={i} href={p.href} {...(kind === "url" ? { target: "_blank", rel: "noopener noreferrer" } : {})} className="link">{p.text}</a>,
      )}
    </span>
  );
}
