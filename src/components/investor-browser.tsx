"use client";

// The old AI-checked tab: counts, AI search box, filters, table and side panel with "Enrich with
// AI". Hidden: it reads the older tables, and no page shows it any more.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition, type FormEvent } from "react";
import {
  chips, emptyView, FILTER_KEYS, FILTERS, PAGE_SIZE, parseView, viewHref, withFilter, type FilterKey, type Option, type SortKey, type View,
} from "@/lib/investors/filters";
import { checkedSearch } from "@/lib/investors/actions";
import type { InvestorRow } from "@/lib/investors/rows";
import { AiBox } from "./ai-box";
import { FilterMenu } from "./filter-menu";
import { InvestorPanel } from "./investor-panel";
import { InvestorTable } from "./investor-table";

interface Props {
  counts: { total: number; requirements: number; fit: number; likely: number };
  rows: InvestorRow[];
  matches: number;
  view: View;
  countries: Option[];
  sources: string[];
}

const number = (n: number) => n.toLocaleString("en-US");

export function InvestorBrowser({ counts, rows, matches, view: loaded, countries, sources }: Props) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [openId, setOpenId] = useState<string | null>(null);
  // The chosen filters show at once, so several can be ticked while the rows still load.
  const [view, setView] = useOptimistic(loaded);
  const go = (next: View | string) =>
    startLoading(() => {
      const href = typeof next === "string" ? next : viewHref(next);
      setView(parseView(new URLSearchParams(href.split("?")[1] ?? "")));
      router.push(href, { scroll: false });
    });

  const countryNames = Object.fromEntries(countries.map((c) => [c.value, c.label]));
  const optionsOf = (key: FilterKey): Option[] =>
    key === "country" ? countries : key === "source" ? sources.map((s) => ({ value: s, label: s })) : (FILTERS[key].options ?? []);
  const applied = chips(view);
  const pages = Math.max(1, Math.ceil(matches / PAGE_SIZE));
  const only = (fit: string) => withFilter(emptyView(false), "fit", [fit]);
  const sortBy = (sort: SortKey) => go({ ...view, sort, desc: view.sort === sort ? !view.desc : sort === "deals" || sort === "ai" || sort === "b2b", page: 1 });

  return (
    <>
      <section aria-label="Counts" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Count label="Total investors" value={counts.total} href={viewHref(emptyView(false))} />
        <Count label="Match our requirements" value={counts.requirements} href={viewHref(emptyView(true))} strong />
        <Count label="Fit" value={counts.fit} href={viewHref(only("fit"))} />
        <Count label="Likely" value={counts.likely} href={viewHref(only("likely"))} />
      </section>

      <section aria-label="Search and filters" className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4">
        <AiBox ask={checkedSearch} example="pre-seed AI investors, B2B, worldwide, who lead rounds" onFound={go} />
        <TextSearch key={view.q} value={view.q} onSearch={(q) => go({ ...view, q, page: 1 })} />
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={view.requirements} className={`btn ${view.requirements ? "btn-primary" : ""}`} onClick={() => go({ ...view, requirements: true, page: 1 })}>
            Our requirements
          </button>
          <button type="button" aria-pressed={applied.length === 0} className={`btn ${applied.length === 0 ? "btn-primary" : ""}`} onClick={() => go(emptyView(false))}>
            All investors
          </button>
          <span aria-hidden className="mx-1 hidden w-px bg-line md:block" />
          {FILTER_KEYS.map((key) => (
            <FilterMenu key={key} label={FILTERS[key].label} options={optionsOf(key)} selected={view.selected[key] ?? []} onChange={(values) => go(withFilter(view, key, values))} />
          ))}
        </div>
        {applied.length > 0 && (
          <ul aria-label="Applied filters" className="flex flex-wrap gap-2">
            {applied.map((chip) => (
              <li key={chip.text}>
                <button type="button" onClick={() => go(chip.without)} className="cursor-pointer rounded-full border border-accent bg-accent-soft px-3 py-1 text-sm hover:line-through" aria-label={`Remove filter ${chip.text}`}>
                  {chip.key === "country" ? `Country: ${countryNames[chip.text.slice(9)] ?? chip.text.slice(9)}` : chip.text} <span aria-hidden>×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Investors" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p aria-live="polite" className="text-sm">
            {loading ? "Loading…" : <><strong>{number(matches)}</strong> {matches === 1 ? "investor matches" : "investors match"}</>}
          </p>
          <div className="flex items-center gap-2">
            {view.sort && <button type="button" className="btn" onClick={() => go({ ...view, sort: null, desc: false, page: 1 })}>Default order</button>}
            {/* A plain link: the route answers with a file. */}
            {matches > 0 && <a className="btn" href={viewHref({ ...view, page: 1 }, "/export")} download>Export CSV</a>}
          </div>
        </div>
        <div className={loading ? "opacity-50 transition-opacity" : "transition-opacity"} aria-busy={loading}>
          {rows.length > 0 ? (
            <InvestorTable rows={rows} view={view} countryNames={countryNames} onSort={sortBy} onOpen={setOpenId} />
          ) : (
            <div className="rounded-lg border border-line bg-surface p-10 text-center">
              <p className="font-medium">{counts.total === 0 ? "There are no investors in the database yet." : "No investor matches these filters."}</p>
              {counts.total > 0 && <p className="mt-1 text-sm text-muted">Remove a filter above, or show all investors.</p>}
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

      {openId && <InvestorPanel key={openId} id={openId} countryNames={countryNames} onClose={() => setOpenId(null)} onChanged={() => router.refresh()} />}
    </>
  );
}

function Count({ label, value, href, strong = false }: { label: string; value: number; href: string; strong?: boolean }) {
  return (
    <Link href={href} scroll={false} className={`on-soft-hover rounded-lg border p-4 hover:bg-accent-soft ${strong ? "on-soft border-accent bg-accent-soft" : "border-line bg-surface"}`}>
      <span className="block text-2xl font-semibold tabular-nums">{number(value)}</span>
      <span className="text-sm text-muted">{label}</span>
    </Link>
  );
}

function TextSearch({ value, onSearch }: { value: string; onSearch: (q: string) => void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSearch(String(new FormData(e.currentTarget).get("q") ?? "").replace(/\s+/g, " ").trim());
  };
  return (
    <form role="search" onSubmit={submit} className="flex gap-2">
      <input name="q" type="search" defaultValue={value} maxLength={100} aria-label="Search by text" placeholder="Search name, contact, website, sector or startup" className="field" />
      <button type="submit" className="btn">Search</button>
    </form>
  );
}
