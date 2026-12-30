// The rows of the "Enrichment" tab, made from the owner's two files in data/enrichment/. Pure,
// except saveEnrichment. No web and no AI.

import type { SupabaseClient } from "@supabase/supabase-js";
import { parseCsv } from "../../../shared/lib/csv.ts";

export const ENRICHMENT_MIGRATION = "20261231000100";
/** Adds NEW_COLUMNS. */
export const CONTACT_MIGRATION = "20261231000200";
export const NEW_COLUMNS = ["why_contact", "how_to_contact", "contact_link", "pakistan_link"] as const;
export const NOT_CHECKED = "Not checked yet";
export const EMAIL_STATUSES = ["Valid", "Unsure", "Invalid", "Not found", NOT_CHECKED] as const;
export const PRIORITIES = ["First", "Second"] as const;
type EmailStatus = (typeof EMAIL_STATUSES)[number];
const SOURCES = ["Our database", "Treg"] as const;

/** What a contact check decides; a newer check replaces all of it together. */
interface Contact {
  partner: string | null;
  role: string | null;
  email: string | null;
  email_status: EmailStatus;
  note: string | null;
  source: (typeof SOURCES)[number] | null;
  checked_at: string | null;
}
export interface EnrichmentRow extends Contact {
  rank: number;
  priority: (typeof PRIORITIES)[number];
  score: number | null;
  investor: string;
  type: string | null;
  country: string | null;
  website: string | null;
  linkedin: string | null;
  check_size: string | null;
  why_contact: string | null;
  how_to_contact: string | null;
  contact_link: string | null;
  pakistan_link: string | null;
}
export type SavedContact = Contact & { investor: string };

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const parts = (text: string | null): string[] => (text ?? "").split(",").map((p) => p.trim()).filter(Boolean);
const sentences = (...texts: (string | null | false)[]): string | null => texts.filter(Boolean).join(". ") || null;

/** Rows by header name. A missing column stops the import. */
function readTable(text: string, file: string, columns: readonly string[]): Record<string, string | null>[] {
  const [header = [], ...lines] = parseCsv(text);
  const names = header.map((h) => h.trim().toLowerCase());
  const missing = columns.filter((c) => !names.includes(c));
  if (missing.length > 0) throw new Error(`${file}: missing column(s) ${missing.join(", ")}`);
  return lines.map((line) => Object.fromEntries(columns.map((c) => [c, line[names.indexOf(c)]?.trim() || null])));
}

function wholeNumber(value: string | null, what: string): number {
  if (!value || !/^\d+$/.test(value)) throw new Error(`${what} is not a whole number: ${value ?? "empty"}`);
  return Number(value);
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[], what: string): T {
  const found = allowed.find((a) => same(a, value ?? ""));
  if (!found) throw new Error(`${what} is not one of ${allowed.join(", ")}: ${value ?? "empty"}`);
  return found;
}

/** "Ann Lee: ann@a.example, bob@a.example" -> each email with its owner; null when the file names none. */
export function readOwners(text: string | null): { email: string; owner: string | null }[] {
  return parts(text).flatMap((part) => {
    const [, owner, email] = /^(?:(.*?)\s*:\s*)?([^\s:]+@[^\s:]+)$/.exec(part) ?? [];
    return email ? [{ email, owner: owner || null }] : [];
  });
}

const INVESTOR_COLUMNS = ["rank", "priority", "score", "investor", "type", "country", "website", "partners", "role", "partner_emails", "partner_email_names", "general_email", "linkedin", "check_size", ...NEW_COLUMNS] as const;
const RESULT_COLUMNS = ["investor", "partner", "role", "email", "status", "email source", "checked on", "what is still missing"] as const;

/** One row for each investor of the first file, with its result from the second one when it has one. */
export function buildEnrichment(investorsCsv: string, resultsCsv: string): EnrichmentRow[] {
  const results = new Map<string, Record<string, string | null>>();
  for (const r of readTable(resultsCsv, "first-results.csv", RESULT_COLUMNS)) {
    const key = (r.investor ?? "").toLowerCase();
    if (!key || results.has(key)) throw new Error(`first-results.csv: investor is empty or there twice: ${r.investor ?? "empty"}`);
    results.set(key, r);
  }
  const seen = new Set<string>();
  const rows = readTable(investorsCsv, "investors.csv", INVESTOR_COLUMNS).map((i): EnrichmentRow => {
    const key = (i.investor ?? "").toLowerCase();
    if (!i.investor || seen.has(key)) throw new Error(`investors.csv: investor is empty or there twice: ${i.investor ?? "empty"}`);
    seen.add(key);
    const result = results.get(key);
    results.delete(key);
    return {
      rank: wholeNumber(i.rank, `${i.investor}: rank`),
      priority: oneOf(i.priority, PRIORITIES, `${i.investor}: priority`),
      score: i.score ? wholeNumber(i.score, `${i.investor}: score`) : null,
      investor: i.investor, type: i.type, country: i.country, website: i.website, linkedin: i.linkedin, check_size: i.check_size,
      why_contact: i.why_contact, how_to_contact: i.how_to_contact, contact_link: i.contact_link, pakistan_link: i.pakistan_link,
      ...(result ? checkedContact(i, result) : savedContact(i)),
    };
  });
  if (results.size > 0) throw new Error(`first-results.csv: not in investors.csv: ${[...results.values()].map((r) => r.investor).join(", ")}`);
  return rows;
}

/** The file's role is that of the partners it lists, not of anyone else. */
const roleOf = (i: Record<string, string | null>, person: string | null): string | null => (person && parts(i.partners).some((p) => same(p, person)) ? i.role : null);

/** Without a check: the email we already have, with its owner's name; else the partners the file lists. */
function savedContact(i: Record<string, string | null>): Contact {
  const names = readOwners(i.partner_email_names);
  const emails = parts(i.partner_emails).map((email) => ({ email, owner: names.find((n) => same(n.email, email))?.owner ?? null }));
  // An email of a partner the file lists comes first.
  const chosen = emails.find((e) => parts(i.partners).some((p) => same(p, e.owner ?? ""))) ?? emails[0];
  const others = emails.filter((e) => e !== chosen).map((e) => (e.owner ? `${e.owner}: ${e.email}` : e.email));
  const listed = i.partners && `${i.partners}${i.role ? ` (${i.role})` : ""}`;
  const partner = chosen ? chosen.owner : i.partners;
  return {
    partner,
    role: chosen ? roleOf(i, partner) : i.role,
    email: chosen?.email ?? null,
    email_status: NOT_CHECKED,
    note: sentences(
      chosen && !chosen.owner && "Our list does not name the owner of this email",
      chosen && listed && !parts(i.partners).some((p) => same(p, chosen.owner ?? "")) && `Partner in our list: ${listed}`,
      others.length > 0 && `Also saved, not checked: ${others.join(", ")}`,
      i.general_email && `General email, not checked: ${i.general_email}`,
    ),
    source: chosen ? "Our database" : null,
    checked_at: null,
  };
}

/** The result of a contact check. A name or role it does not have comes from the investor list, when that has it. */
function checkedContact(i: Record<string, string | null>, r: Record<string, string | null>): Contact {
  const status = oneOf(r.status, EMAIL_STATUSES, `${r.investor}: status`);
  const date = r["checked on"];
  if (status === NOT_CHECKED ? date : !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`${r.investor}: "checked on" does not fit the status ${status}: ${date ?? "empty"}`);
  if (!r.email && !["Not found", NOT_CHECKED].includes(status)) throw new Error(`${r.investor}: ${status}, but no email`);
  const owner = r.email && readOwners(i.partner_email_names).find((n) => same(n.email, r.email!))?.owner;
  const partner = owner || r.partner;
  const role = r.role ?? roleOf(i, partner);
  const missing = (r["what is still missing"] ?? "").split(/\.\s+/).flatMap((s) => {
    // What the investor list now answers is no longer missing.
    if (/^full name of /i.test(s) && owner) return [];
    if (same(s, "Role")) return role ? [] : ["Role not known"];
    return s;
  });
  return { partner, role, email: r.email, email_status: status, note: sentences(...missing), source: r["email source"] ? oneOf(r["email source"], SOURCES, `${r.investor}: email source`) : null, checked_at: date };
}

/** The rows to write. A saved result stays when the files have none for this investor, or an older one. */
export function keepResults(rows: readonly EnrichmentRow[], saved: readonly SavedContact[]): { rows: EnrichmentRow[]; kept: number } {
  const byName = new Map(saved.map((s) => [s.investor.toLowerCase(), s]));
  let kept = 0;
  const out = rows.map((row) => {
    const old = byName.get(row.investor.toLowerCase());
    if (!old) return row;
    // The saved spelling is the key of its row.
    const { investor, ...contact } = old;
    if (!contact.checked_at || (row.checked_at && row.checked_at >= contact.checked_at)) return { ...row, investor };
    kept++;
    return { ...row, investor, ...contact };
  });
  return { rows: out, kept };
}

/** One line for each priority: "First: 26 (Valid 10, ...)". Every row is counted. */
export function totals(rows: readonly { priority: string; email_status: string }[]): string[] {
  const line = (name: string, of: readonly { email_status: string }[]) =>
    `${name}: ${of.length} (${EMAIL_STATUSES.map((s) => `${s} ${of.filter((r) => r.email_status === s).length}`).join(", ")})`;
  return [...PRIORITIES.map((p) => line(p, rows.filter((r) => r.priority === p))), line("Total", rows)];
}

const PAGE = 1000; // Supabase returns at most 1000 rows per request
const CONTACT_COLUMNS = "partner, role, email, email_status, note, source, checked_at";

async function readSaved(db: SupabaseClient): Promise<(SavedContact & { priority: string })[]> {
  const out: (SavedContact & { priority: string })[] = [];
  for (;;) {
    const { data, error } = await db.from("db_enrichment").select(`investor, priority, ${CONTACT_COLUMNS}`).order("id").range(out.length, out.length + PAGE - 1);
    if (error?.code === "PGRST205" || error?.code === "42P01") throw new Error(`the table db_enrichment is missing. Run migration ${ENRICHMENT_MIGRATION}_enrichment.sql.`);
    if (error) throw new Error(`db_enrichment: ${error.message || error.code}`);
    out.push(...(data as unknown as typeof out));
    if (data.length < PAGE) return out;
  }
}

/** Saves all rows in one request, so either all or none are written, and reads them back for the totals. */
export async function saveEnrichment(db: SupabaseClient, rows: readonly EnrichmentRow[], log: (line: string) => void): Promise<void> {
  const next = keepResults(rows, await readSaved(db));
  const { error } = await db.from("db_enrichment").upsert(next.rows, { onConflict: "investor" });
  if (error?.code === "PGRST204" || error?.code === "42703") throw new Error(`db_enrichment has no column for ${NEW_COLUMNS.join(", ")}. Run migration ${CONTACT_MIGRATION}_enrichment_contact.sql.`);
  if (error) throw new Error(`db_enrichment: ${error.message || error.code}`);
  if (next.kept > 0) log(`${next.kept} saved result(s) kept: the files have none for them, or an older one`);
  const now = await readSaved(db);
  // A result cost a check, so a row is never removed here.
  if (now.length !== next.rows.length) log(`${now.length - next.rows.length} investor(s) in the database are not in investors.csv; they were left as they are`);
  for (const line of totals(now)) log(line);
}
