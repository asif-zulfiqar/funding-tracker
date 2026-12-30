"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { enrich, investorDetails } from "@/lib/investors/actions";
import type { InvestorDetails, Proof } from "@/lib/investors/data";
import { label } from "@/lib/investors/filters";
import { aiText, b2bText, geographyText, stageText, voiceStartups } from "@/lib/investors/rows";
import { FitBadge, RowLinks, Value } from "./investor-table";

interface Props {
  id: string;
  countryNames: Record<string, string>;
  onClose: () => void;
  /** The investor was changed: load the table again. */
  onChanged: () => void;
}

export function InvestorPanel({ id, countryNames, onClose, onChanged }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [details, setDetails] = useState<InvestorDetails | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [enriching, startEnriching] = useTransition();

  useEffect(() => {
    dialog.current?.showModal();
    let current = true;
    investorDetails(id)
      .then((r) => {
        if (!current) return;
        if (r.ok) setDetails(r.details);
        else setProblem(r.problem);
      })
      .catch(() => current && setProblem("The server did not answer. Please try again."));
    return () => {
      current = false;
    };
  }, [id]);

  const runEnrich = () => {
    setNote(null);
    startEnriching(async () => {
      try {
        const r = await enrich(id);
        setNote({ ok: r.ok, message: r.message });
        if (r.details) {
          setDetails(r.details);
          onChanged();
        }
      } catch {
        setNote({ ok: false, message: "The server did not answer in time. Reopen this investor to see whether it was saved." });
      }
    });
  };

  const r = details?.row;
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
          <div className="min-w-0">
            <h2 id="panel-title" className="text-xl font-semibold [overflow-wrap:anywhere]">{r?.name ?? (problem ? "Investor" : "Loading…")}</h2>
            {r?.contact_names?.length ? <p className="text-muted">{r.contact_names.join(", ")}</p> : null}
          </div>
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>Close</button>
        </div>

        {problem && <p role="alert" className="text-bad">{problem}</p>}
        {!details && !problem && <div role="status" className="h-64 animate-pulse rounded-lg bg-accent-soft"><span className="sr-only">Loading…</span></div>}

        {details && r && (
          <>
            <RowLinks row={r} />

            <div className="flex flex-col gap-2 rounded-lg border border-line p-4">
              <p className="flex flex-wrap items-center gap-2"><FitBadge status={r.fit_status} /><span className="text-muted">Check status: {label(r.check_status)}</span></p>
              {r.fit_reason && <p className="[overflow-wrap:anywhere]">{r.fit_reason}</p>}
              {details.fitCheckedAt && <p className="text-xs text-muted">Website last checked {details.fitCheckedAt.slice(0, 10)}{details.siteProblem && `: ${details.siteProblem}`}</p>}
              <div className="mt-1">
                <button type="button" className="btn" disabled={enriching || details.noEnrich !== null} onClick={runEnrich}>{enriching ? "Reading the website…" : "Enrich with AI"}</button>
                <p className="mt-1 text-xs text-muted">{details.noEnrich ?? "Reads at most 3 pages of its own website. Takes up to a few minutes."}</p>
              </div>
              <div aria-live="polite">{note && <p className={note.ok ? "text-foreground" : "text-bad"}>{note.message}</p>}</div>
            </div>

            <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted">
              <dt>Type</dt><dd><Value text={r.type && label(r.type)} /></dd>
              <dt>Stage</dt><dd><Value text={stageText(r)} /></dd>
              <dt>AI</dt><dd><Value text={aiText(r)} /></dd>
              <dt>B2B</dt><dd><Value text={b2bText(r)} /></dd>
              <dt>Geography</dt><dd><Value text={geographyText(r)} />{r.geo_note && <span className="block text-muted">{r.geo_note}</span>}</dd>
              <dt>Country</dt><dd><Value text={r.country && (countryNames[r.country] ?? r.country)} /></dd>
              <dt>Check size</dt><dd><Value text={r.check_size} /></dd>
              <dt>Leads rounds</dt><dd><Value text={r.leads_rounds} /></dd>
              <dt>Verticals</dt><dd><Value text={r.verticals?.join(", ") ?? null} /></dd>
              <dt>Early deals</dt><dd><Value text={r.early_deal_count === null ? null : String(r.early_deal_count)} /></dd>
              <dt>Voice AI</dt><dd>{label(r.voice_ai)}</dd>
              <dt>Voice AI startups</dt><dd><Value text={voiceStartups(r).join(", ")} /></dd>
              {r.founder_notes && <><dt>Notes for founders</dt><dd className="whitespace-pre-line">{r.founder_notes}</dd></>}
              {details.facts.map((f) => <Fact key={f.label} {...f} />)}
              <dt>Sources</dt><dd>{details.sources.join(", ")}</dd>
              {details.links.length > 0 && (
                <><dt>More links</dt><dd className="flex flex-wrap gap-3">{details.links.map((l) => <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer" className="link">{l.label}</a>)}</dd></>
              )}
            </dl>

            <Proofs title="Proof" empty="No quote or deal is saved yet." items={details.proofs} />
            {details.scanned.length > 0 && <Proofs title={`Website text (not AI-checked), read ${details.scannedAt?.slice(0, 10) ?? ""}`} empty="" items={details.scanned} />}
            {details.claims.length > 0 && <Proofs title="What investor lists say (not checked)" empty="" items={details.claims} />}
          </>
        )}
      </div>
    </dialog>
  );
}

function Fact({ label: name, value }: { label: string; value: string }) {
  return <><dt>{name}</dt><dd>{value}</dd></>;
}

function Proofs({ title, empty, items }: { title: string; empty: string; items: Proof[] }) {
  return (
    <section>
      <h3 className="mb-2 font-semibold">{title}</h3>
      {items.length === 0 ? <p className="text-muted">{empty}</p> : (
        <ul className="flex flex-col gap-3">
          {items.map((p, i) => (
            <li key={i} className="[overflow-wrap:anywhere]">
              <p><span className="text-muted">{p.point}:</span> {p.value}</p>
              {p.quote && <blockquote className="mt-0.5 border-l-2 border-line pl-3">“{p.quote}”</blockquote>}
              {p.url && <a href={p.url} target="_blank" rel="noopener noreferrer" className="link text-xs">{p.url}</a>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
