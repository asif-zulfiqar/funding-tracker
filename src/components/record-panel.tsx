"use client";

// The side panel: every column of one record that has a value, read in full from its own list.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { readRecord } from "@/app/actions";
import { columnOf, LISTS, type Column, type OpenList } from "@/lib/database/lists";
import { cellText, checkedOn, firstEmail, linkParts, webLinks, type Row } from "@/lib/database/rows";
import { Status } from "./status-meter";

/** emails: the addresses the row of the table shows, for a list that keeps them in several columns. */
export function RecordPanel({ list: key, id, name, emails, onClose }: { list: OpenList; id: number; name: string; emails: string | null; onClose: () => void }) {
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

  // A click beside the panel closes it; on another record it opens that one.
  const outside = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget || e.clientX >= e.currentTarget.getBoundingClientRect().left) return;
    dialog.current?.close();
    document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-record]")?.click();
  };

  return (
    <dialog ref={dialog} onClose={onClose} onClick={outside} aria-labelledby="panel-title" className="panel">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="panel-title">{name}</h2>
          {row?.email_status && <div className="mt-1.5"><Status value={String(row.email_status)} /></div>}
        </div>
        <button type="button" className="btn flex-none" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      {problem && <p role="alert" className="mt-4 text-bad">{problem}</p>}
      {!row && !problem && <div role="status" className="bone mt-5 h-64"><span className="sr-only">Loading…</span></div>}
      {row && <Actions row={row} email={firstEmail(cellText(row, "email")) ?? firstEmail(emails)} />}
      {row && (key === "enrichment" ? <InvestorFacts row={row} /> : <dl><Facts row={row} columns={list.columns} /></dl>)}
      {row && list.findings.length > 0 && (
        <section>
          <h3>Our findings</h3>
          {/* Without a row in db_investor_checks nothing is known, and early_deals is empty. */}
          {row.early_deals === null ? <p className="mt-1 text-muted">We have not checked this one.</p> : <dl><Facts row={row} columns={list.findings} /></dl>}
        </section>
      )}
    </dialog>
  );
}

/** What to do with this record. Only the first address of each kind; all of them are below. */
function Actions({ row, email }: { row: Row; email: string | null }) {
  const [copied, setCopied] = useState<string | null>(null);
  const links = ["website", "linkedin", "application_link"].flatMap((key) => {
    const [url] = webLinks(cellText(row, key));
    return url ? [{ key, url, label: key === "application_link" ? "Apply" : columnOf(LISTS.enrichment, key).label }] : [];
  });
  if (!email && links.length === 0) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(email!);
      setCopied("Copied");
    } catch {
      setCopied("Could not copy");
    }
    setTimeout(() => setCopied(null), 2000);
  };
  return (
    <div className="actions">
      {email && <button type="button" className="btn btn-primary" onClick={copy}><span aria-live="polite">{copied ?? "Copy email"}</span></button>}
      {links.map((l) => <a key={l.key} href={l.url} target="_blank" rel="noopener noreferrer" className="btn">{l.label}</a>)}
    </div>
  );
}

/** An investor of "Enrichment": what is needed to write to it comes first, and a gap is named. */
function InvestorFacts({ row }: { row: Row }) {
  const { columns } = LISTS.enrichment;
  const text = (key: string) => cellText(row, key);
  const known = (key: string) => { const value = text(key); return value ? <Parts text={value} /> : <None />; };
  const above = ["investor", "partner", "role", "email", "email_status", "priority", "score", "country", "check_size", "why_contact", "how_to_contact", "contact_link", "pakistan_link", "checked_at"];
  return (
    <dl>
      <Fact label="Partner">{known("partner")}{text("role") && <><br /><span className="text-muted">{text("role")}</span></>}</Fact>
      <Fact label="Email">{!text("email") && text("email_status") === "Not found" ? <span className="text-muted">Not found</span> : known("email")}</Fact>
      <Fact label="Priority">{text("priority")}{text("score") && `, score ${text("score")}`}</Fact>
      {["country", "check_size", "why_contact", "how_to_contact", "contact_link", "pakistan_link"].map((key) => <Fact key={key} label={columnOf(LISTS.enrichment, key).label}>{known(key)}</Fact>)}
      <Facts row={row} columns={columns.filter((c) => !above.includes(c.key))} />
      {text("checked_at") && <Fact label="Checked on">{checkedOn(text("checked_at")!)}</Fact>}
    </dl>
  );
}

const None = () => <span className="text-muted">Not stated</span>;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <><dt>{label}</dt><dd>{children}</dd></>;
}

function Facts({ row, columns }: { row: Row; columns: readonly Column[] }) {
  return columns.map((col) => {
    const text = cellText(row, col.key);
    return text === null ? null : <Fact key={col.key} label={col.label}><span className="whitespace-pre-line"><Parts text={text} /></span></Fact>;
  });
}

/** The text with every web and email address in it as a link. */
export function Parts({ text, className = "link" }: { text: string; className?: string }) {
  return linkParts(text).map((p, i) =>
    p.href === null ? p.text : <a key={i} href={p.href} {...(p.href.startsWith("mailto:") ? {} : { target: "_blank", rel: "noopener noreferrer" })} className={className} onClick={(e) => e.stopPropagation()}>{p.text}</a>,
  );
}
