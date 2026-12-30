"use client";

// The start page: which First Priority investors can be written to now, and how big each list is.

import Link from "next/link";
import { Suspense, use, useState } from "react";
import { emptyView, LISTS, RECORD_LISTS, viewHref, type ListView } from "@/lib/database/lists";
import { cellText, type Row } from "@/lib/database/rows";
import { Icon } from "./icons";
import { RecordPanel } from "./record-panel";
import { Header, number, type Counts } from "./shell";
import { StatusMeter } from "./status-meter";

const SHOWN = 6;
const enrichment = (values: ListView["values"], rest: Partial<ListView> = {}) => viewHref({ ...emptyView("enrichment"), values, ...rest });

export function Overview({ first, counts }: { first: { ok: true; rows: Row[] } | { ok: false; problem: string }; counts: Promise<Counts> }) {
  return (
    <>
      <Header title="Overview" />
      <div className="overview">
        {first.ok ? <Ready rows={first.rows} /> : <div role="alert"><p className="lead">The investors could not be loaded.</p><p>{first.problem}</p></div>}
        <h2>What is in the database</h2>
        <Suspense fallback={<div role="status" className="bone mt-3 h-56"><span className="sr-only">Loading…</span></div>}><Sizes counts={counts} /></Suspense>
      </div>
    </>
  );
}

function Ready({ rows }: { rows: Row[] }) {
  const [open, setOpen] = useState<Row | null>(null);
  const ready = rows.filter((r) => r.email_status === "Valid");
  const counts: Record<string, number> = {};
  for (const r of rows) counts[String(r.email_status)] = (counts[String(r.email_status)] ?? 0) + 1;
  if (rows.length === 0) return <><p className="lead">There are no first priority investors yet.</p><p>Run npm run import:enrichment to load them.</p></>;
  return (
    <>
      <p className="lead">{number(ready.length)} of {number(rows.length)} first priority investors {ready.length === 1 ? "is" : "are"} ready to contact.</p>
      <StatusMeter counts={counts} action={{ href: (status) => enrichment({ priority: ["First"], status: [status] }) }} />
      <h2>Ready to contact</h2>
      <p>{ready.length > 0 ? "First priority investors with a working email, highest score first." : "No first priority investor has a working email yet."}</p>
      {ready.length > 0 && (
        <div className="ready">
          {ready.slice(0, SHOWN).map((r) => (
            <button key={r.record_id} type="button" data-record onClick={() => setOpen(r)}>
              <span><b>{r.name}</b><small>{cellText(r, "country") ?? "Country not stated"}</small></span>
              <span><b>{cellText(r, "partner") ?? "Partner not stated"}</b><small>{cellText(r, "email")}</small></span>
              <small>{cellText(r, "why_contact")}</small>
              <Icon name="next" />
            </button>
          ))}
        </div>
      )}
      {ready.length > SHOWN && <Link href={enrichment({ priority: ["First"], status: ["Valid"] }, { sort: "score", desc: true })} className="btn mt-3">Show all {number(ready.length)}</Link>}
      {open && <RecordPanel key={open.record_id} list="enrichment" id={open.record_id} name={open.name} emails={null} onClose={() => setOpen((now) => (now === open ? null : now))} />}
    </>
  );
}

function Sizes({ counts }: { counts: Promise<Counts> }) {
  const all = use(counts);
  if (all.all === null) return <p role="alert">The lists could not be counted. Please reload the page.</p>;
  const sizes = RECORD_LISTS.map((list) => ({ list, n: all[list] ?? 0 })).sort((a, b) => b.n - a.n);
  const most = Math.max(1, sizes[0].n);
  return (
    <>
      <p>{number(all.all)} records in seven lists.</p>
      <div className="sizes">
        {sizes.map(({ list, n }) => <Link key={list} href={`/?tab=${list}`}>{LISTS[list].tab}<span>{number(n)}</span><i aria-hidden style={{ width: `${(n / most) * 100}%` }} /></Link>)}
      </div>
    </>
  );
}
