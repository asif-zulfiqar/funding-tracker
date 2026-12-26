// The SEC's monthly "Exempt Investment Advisers" file (Form ADV exempt reporting advisers).
// Item 2.B(1) = Y means the adviser advises solely venture capital funds. Columns are found by
// header name, never by position. Only the name, country, website, filing date, SEC number and
// CRD number are read: no phone numbers, street addresses or people's names.

import { COUNTRIES, type CountryCode } from "../../../shared/constants.ts";
import { normalizeName } from "../../../shared/lib/collect/names.ts";
import { cleanWebsite } from "../../../shared/lib/import/websites.ts";

export const SEC_FILE_NAME = "sec-exempt-advisers.csv";
export const SEC_ENCODING = "windows-1252";

export const SEC_COLUMNS = {
  name: "Primary Business Name",
  country: "Main Office Country",
  website: "Website Address",
  filingDate: "Latest ADV Filing Date",
  ventureOnly: "2B(1)",
  secNumber: "SEC#",
  crd: "Organization CRD#",
} as const;
type ColumnKey = keyof typeof SEC_COLUMNS;

export const SEC_SOURCE = "SEC Form ADV, Exempt Reporting Advisers file";
export const SEC_CHECK_REASON = "SEC Form ADV item 2.B(1): adviser solely to venture capital funds; website not opened";
export const SEC_EVIDENCE_KIND = "sec_adv";
export const SEC_LOOKBACK_MONTHS = 12;

export const REJECT_REASONS = {
  notVentureOnly: "2B(1) is not Y (not solely venture capital)",
  noCountry: "no main office country",
  otherCountry: "main office country not in our list",
  noName: "no business name",
  noCrd: "no CRD number",
  badDate: "filing date missing or not MM/DD/YYYY",
  oldFiling: `latest filing more than ${SEC_LOOKBACK_MONTHS} months before the newest in the file`,
  noWebsite: "no website",
  onlySocial: "only email, social or directory addresses",
  duplicateWebsite: "repeat of a website kept from a newer filing",
  duplicateName: "repeat of a name kept from a newer filing",
} as const;

const COUNTRY_BY_NAME = new Map<string, CountryCode>(COUNTRIES.map((c) => [c.name.toLowerCase(), c.code]));

export interface SecFirm {
  name: string;
  normalizedName: string;
  country: CountryCode;
  website: string;
  host: string;
  secNumber: string | null;
  crd: string;
  /** "YYYY-MM-DD" */
  filingDate: string;
  sourceUrl: string;
}

export interface SecPlan {
  rowsRead: number;
  newestFilingDate: string | null;
  cutoffDate: string | null;
  firms: SecFirm[];
  rejects: Map<string, number>;
}

/** Index of each needed column, by header name (case and spaces ignored). Throws if any is missing. */
export function findSecColumns(header: readonly string[]): Record<ColumnKey, number> {
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const names = header.map(norm);
  const out = {} as Record<ColumnKey, number>;
  const missing: string[] = [];
  for (const key of Object.keys(SEC_COLUMNS) as ColumnKey[]) {
    const i = names.indexOf(norm(SEC_COLUMNS[key]));
    if (i < 0) missing.push(`"${SEC_COLUMNS[key]}"`);
    out[key] = i;
  }
  if (missing.length > 0) {
    throw new Error(`the SEC file has no column ${missing.join(", ")}. Is it the "Exempt Investment Advisers" file?`);
  }
  return out;
}

/** "MM/DD/YYYY" -> "YYYY-MM-DD", or null when it is not a real date. */
export function parseSecDate(value: string | undefined): string | null {
  const m = (value ?? "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const [month, day, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 10);
}

/** The same day N months earlier ("2026-11-30" -> "2025-11-30"; 29 Feb -> 28 Feb). */
export function monthsEarlier(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 - months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

export const secSourceUrl = (crd: string) => `https://adviserinfo.sec.gov/firm/summary/${crd}`;

/**
 * Keeps venture-capital-only advisers in our countries, with a filing within 12 months of the
 * newest filing in the file and a website of their own. Repeats (same website host or same
 * normalized name) keep the newest filing.
 */
export function planSecImport(rows: readonly string[][]): SecPlan {
  if (rows.length === 0) throw new Error("the SEC file is empty");
  const col = findSecColumns(rows[0]);
  const data = rows.slice(1);
  const rejects = new Map<string, number>();
  const reject = (reason: string) => rejects.set(reason, (rejects.get(reason) ?? 0) + 1);
  const cell = (row: readonly string[], key: ColumnKey) => (row[col[key]] ?? "").trim();

  // The newest filing date of the whole file sets the 12-month window.
  let newest: string | null = null;
  for (const row of data) {
    const d = parseSecDate(cell(row, "filingDate"));
    if (d && (!newest || d > newest)) newest = d;
  }
  const cutoff = newest ? monthsEarlier(newest, SEC_LOOKBACK_MONTHS) : null;

  const candidates: SecFirm[] = [];
  for (const row of data) {
    if (cell(row, "ventureOnly").toUpperCase() !== "Y") { reject(REJECT_REASONS.notVentureOnly); continue; }
    const countryName = cell(row, "country");
    if (!countryName) { reject(REJECT_REASONS.noCountry); continue; }
    const country = COUNTRY_BY_NAME.get(countryName.toLowerCase());
    if (!country) { reject(REJECT_REASONS.otherCountry); continue; }
    const name = cell(row, "name").replace(/\s+/g, " ");
    const normalizedName = normalizeName(name);
    if (!normalizedName) { reject(REJECT_REASONS.noName); continue; }
    const crd = cell(row, "crd");
    if (!/^\d+$/.test(crd)) { reject(REJECT_REASONS.noCrd); continue; }
    const filingDate = parseSecDate(cell(row, "filingDate"));
    if (!filingDate || !cutoff) { reject(REJECT_REASONS.badDate); continue; }
    if (filingDate < cutoff) { reject(REJECT_REASONS.oldFiling); continue; }
    const site = cleanWebsite(cell(row, "website"));
    if (!site.ok) { reject(site.reason === "no website" ? REJECT_REASONS.noWebsite : REJECT_REASONS.onlySocial); continue; }
    candidates.push({
      name, normalizedName, country, website: site.website, host: site.host,
      secNumber: cell(row, "secNumber") || null, crd, filingDate, sourceUrl: secSourceUrl(crd),
    });
  }

  // Newest filing first, so repeats keep it.
  candidates.sort((a, b) => b.filingDate.localeCompare(a.filingDate) || Number(b.crd) - Number(a.crd));
  const hosts = new Set<string>();
  const names = new Set<string>();
  const firms: SecFirm[] = [];
  for (const f of candidates) {
    if (hosts.has(f.host)) { reject(REJECT_REASONS.duplicateWebsite); continue; }
    if (names.has(f.normalizedName)) { reject(REJECT_REASONS.duplicateName); continue; }
    hosts.add(f.host);
    names.add(f.normalizedName);
    firms.push(f);
  }
  return { rowsRead: data.length, newestFilingDate: newest, cutoffDate: cutoff, firms, rejects };
}

// --- Database rows ------------------------------------------------------------

export interface SecEvidence {
  kind: typeof SEC_EVIDENCE_KIND;
  source: typeof SEC_SOURCE;
  sec_number: string | null;
  crd: string;
  filing_date: string;
  evidence_url: string;
}

export function secEvidence(f: SecFirm): SecEvidence {
  return { kind: SEC_EVIDENCE_KIND, source: SEC_SOURCE, sec_number: f.secNumber, crd: f.crd, filing_date: f.filingDate, evidence_url: f.sourceUrl };
}

/** A new investors row. status stays unverified. */
export function secInsertRow(f: SecFirm, nowIso: string): Record<string, unknown> {
  return {
    name: f.name,
    normalized_name: f.normalizedName,
    type: "vc",
    country: f.country,
    website: f.website,
    source_url: f.sourceUrl,
    status: "unverified",
    check_status: "confirmed",
    check_reason: SEC_CHECK_REASON,
    check_evidence: secEvidence(f),
    checked_at: nowIso,
  };
}

export interface ExistingInvestor {
  id: string;
  normalized_name: string;
  type: string | null;
  country: string | null;
  website: string | null;
  source_url: string | null;
  check_status: string | null;
}

/** Update for a firm already saved: empty fields filled; confirmed only if not confirmed yet. */
export function secPatch(existing: ExistingInvestor, f: SecFirm, nowIso: string): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (existing.type === null) patch.type = "vc";
  if (existing.country === null) patch.country = f.country;
  if (existing.website === null) patch.website = f.website;
  if (existing.source_url === null) patch.source_url = f.sourceUrl;
  if (existing.check_status !== "confirmed") {
    patch.check_status = "confirmed";
    patch.check_reason = SEC_CHECK_REASON;
    patch.check_evidence = secEvidence(f);
    patch.checked_at = nowIso;
  }
  return patch;
}

export interface SecSaveSplit {
  inserts: SecFirm[];
  updates: { id: string; firm: SecFirm; patch: Record<string, unknown> }[];
  unchanged: number;
}

/**
 * Splits firms into new rows and updates. A saved firm matches by normalized name, else by
 * website host. Running twice changes nothing the second time.
 */
export function splitForSave(firms: readonly SecFirm[], existing: readonly ExistingInvestor[], nowIso: string, hostOfUrl: (u: string) => string | null): SecSaveSplit {
  const byName = new Map(existing.map((e) => [e.normalized_name, e]));
  const byHost = new Map<string, ExistingInvestor>();
  for (const e of existing) {
    const h = e.website ? hostOfUrl(e.website) : null;
    if (h && !byHost.has(h)) byHost.set(h, e);
  }
  const split: SecSaveSplit = { inserts: [], updates: [], unchanged: 0 };
  const touched = new Set<string>();
  for (const f of firms) {
    const match = byName.get(f.normalizedName) ?? byHost.get(f.host);
    if (!match) { split.inserts.push(f); continue; }
    if (touched.has(match.id)) { split.unchanged++; continue; }
    touched.add(match.id);
    const patch = secPatch(match, f, nowIso);
    if (Object.keys(patch).length === 0) split.unchanged++;
    else split.updates.push({ id: match.id, firm: f, patch });
  }
  return split;
}
