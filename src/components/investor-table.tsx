"use client";

import type { SortKey, View } from "@/lib/investors/filters";
import { label } from "@/lib/investors/filters";
import { aiText, b2bText, geographyText, NOT_STATED, stageText, voiceStartups, type InvestorRow } from "@/lib/investors/rows";

interface Props {
  rows: InvestorRow[];
  view: View;
  countryNames: Record<string, string>;
  onSort: (key: SortKey) => void;
  onOpen: (id: string) => void;
}

const HEADS: { text: string; sort?: SortKey }[] = [
  { text: "Name", sort: "name" }, { text: "Type", sort: "type" }, { text: "Stage" }, { text: "AI", sort: "ai" }, { text: "B2B", sort: "b2b" },
  { text: "Geography", sort: "geography" }, { text: "Country", sort: "country" }, { text: "Check size" }, { text: "Voice AI startups", sort: "deals" },
  { text: "Status", sort: "status" }, { text: "Links" },
];

/** Unknown is shown in grey as "Not stated", never as "No". */
export function Value({ text }: { text: string | null }) {
  return !text || text === NOT_STATED ? <span className="text-muted">{NOT_STATED}</span> : <>{text}</>;
}

const FIT_STYLE: Record<string, string> = {
  fit: "border-accent bg-accent text-on-accent", likely: "border-accent bg-accent-soft", review: "border-line", not_fit: "border-line", unchecked: "border-line text-muted",
};
export function FitBadge({ status }: { status: string }) {
  return <span className={`inline-block rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${FIT_STYLE[status] ?? ""}`}>{label(status)}</span>;
}

function Startups({ row }: { row: InvestorRow }) {
  const all = voiceStartups(row);
  if (all.length === 0) return <Value text={null} />;
  return <span title={all.join(", ")}>{all.slice(0, 3).join(", ")}{all.length > 3 && <span className="text-muted"> +{all.length - 3} more</span>}</span>;
}

export function RowLinks({ row }: { row: InvestorRow }) {
  const links = [["Website", row.website], ["LinkedIn", row.linkedin_url], ["Apply", row.apply_url]].filter((l): l is [string, string] => Boolean(l[1]));
  if (links.length === 0) return <span className="text-muted">None</span>;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {links.map(([text, url]) => (
        <a key={text} href={url} target="_blank" rel="noopener noreferrer" className="link" onClick={(e) => e.stopPropagation()}>{text}<span className="sr-only"> of {row.name}</span></a>
      ))}
    </span>
  );
}

export function InvestorTable({ rows, view, countryNames, onSort, onOpen }: Props) {
  const country = (r: InvestorRow) => (r.country ? (countryNames[r.country] ?? r.country) : null);
  const type = (r: InvestorRow) => (r.type ? label(r.type) : null);
  const contacts = (r: InvestorRow) => {
    const names = r.contact_names ?? [];
    return names.length > 0 ? <span className="block text-xs text-muted">{names.slice(0, 2).join(", ")}{names.length > 2 && ` +${names.length - 2}`}</span> : null;
  };
  return (
    <>
      <div className="hidden overflow-x-auto rounded-lg border border-line bg-surface md:block">
        <table className="w-full min-w-[1150px] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted">
            <tr>
              {HEADS.map((h) => (
                <th key={h.text} scope="col" aria-sort={h.sort && view.sort === h.sort ? (view.desc ? "descending" : "ascending") : undefined} className="px-3 py-2 font-medium whitespace-nowrap">
                  {h.sort ? (
                    <button type="button" onClick={() => onSort(h.sort as SortKey)} className="cursor-pointer hover:text-foreground">
                      {h.text} <span aria-hidden>{view.sort === h.sort ? (view.desc ? "↓" : "↑") : "↕"}</span>
                    </button>
                  ) : h.text}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} onClick={() => onOpen(r.id)} className="on-soft-hover cursor-pointer border-b border-line align-top last:border-0 hover:bg-accent-soft">
                <td className="max-w-60 px-3 py-2.5">
                  <button type="button" className="cursor-pointer text-left font-medium [overflow-wrap:anywhere] hover:underline">{r.name}</button>
                  {contacts(r)}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap"><Value text={type(r)} /></td>
                <td className="px-3 py-2.5"><Value text={stageText(r)} /></td>
                <td className="px-3 py-2.5"><Value text={aiText(r)} /></td>
                <td className="px-3 py-2.5"><Value text={b2bText(r)} /></td>
                <td className="px-3 py-2.5"><Value text={geographyText(r)} /></td>
                <td className="px-3 py-2.5"><Value text={country(r)} /></td>
                <td className="max-w-40 px-3 py-2.5"><Value text={r.check_size} /></td>
                <td className="max-w-56 px-3 py-2.5"><Startups row={r} /></td>
                <td className="px-3 py-2.5"><FitBadge status={r.fit_status} /><span className="mt-1 block text-xs text-muted">{label(r.check_status)}</span></td>
                <td className="px-3 py-2.5"><RowLinks row={r} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col gap-3 md:hidden">
        {rows.map((r) => (
          <li key={r.id} onClick={() => onOpen(r.id)} className="cursor-pointer rounded-lg border border-line bg-surface p-4 text-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <button type="button" className="text-left text-base font-medium [overflow-wrap:anywhere]">{r.name}</button>
                {contacts(r)}
              </div>
              <FitBadge status={r.fit_status} />
            </div>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 [&_dt]:text-muted">
              <dt>Type</dt><dd><Value text={type(r)} /></dd>
              <dt>Stage</dt><dd><Value text={stageText(r)} /></dd>
              <dt>AI</dt><dd><Value text={aiText(r)} /></dd>
              <dt>B2B</dt><dd><Value text={b2bText(r)} /></dd>
              <dt>Geography</dt><dd><Value text={geographyText(r)} /></dd>
              <dt>Country</dt><dd><Value text={country(r)} /></dd>
              <dt>Check size</dt><dd><Value text={r.check_size} /></dd>
              <dt>Voice AI startups</dt><dd><Startups row={r} /></dd>
              <dt>Check status</dt><dd>{label(r.check_status)}</dd>
            </dl>
            <div className="mt-3"><RowLinks row={r} /></div>
          </li>
        ))}
      </ul>
    </>
  );
}
