// One row of the investor_search view, its texts, and the CSV made from it. Pure.

import type { CheckStatus, FitStatus } from "../../../shared/constants.ts";
import { toCsv } from "../../../shared/lib/csv.ts";
import { label } from "./filters.ts";

export interface InvestorRow {
  id: string;
  name: string;
  type: string | null;
  country: string | null;
  website: string | null;
  linkedin_url: string | null;
  apply_url: string | null;
  contact_names: string[] | null;
  verticals: string[] | null;
  check_size: string | null;
  leads_rounds: string | null;
  geo_note: string | null;
  founder_notes: string | null;
  early_startups: string[] | null;
  early_deal_count: number | null;
  voice_ai: string;
  voice_startups: string[] | null;
  check_status: CheckStatus;
  fit_status: FitStatus;
  fit_reason: string | null;
  directory_source: string[] | null;
  stages: string[] | null;
  is_early: boolean | null;
  is_ai: boolean | null;
  is_b2b: boolean | null;
  geography: string;
}

export const ROW_COLUMNS =
  "id, name, type, country, website, linkedin_url, apply_url, contact_names, verticals, check_size, leads_rounds, geo_note, founder_notes, early_startups, early_deal_count, voice_ai, voice_startups, check_status, fit_status, fit_reason, directory_source, stages, is_early, is_ai, is_b2b, geography";

export const NOT_STATED = "Not stated";

/** What each point says. Unknown is "Not stated", never "No". */
export const stageText = (r: InvestorRow): string =>
  r.stages?.length ? r.stages.map(label).join(", ") : r.is_early ? "Early stage" : NOT_STATED;
export const aiText = (r: InvestorRow): string => (r.is_ai ? "Yes" : NOT_STATED);
export const b2bText = (r: InvestorRow): string => (r.is_b2b === null ? NOT_STATED : r.is_b2b ? "Yes" : "Consumer only");
export const geographyText = (r: InvestorRow): string => label(r.geography);

/** Voice AI startups it backed: from the early deals and from its website or deals file, each once. */
export function voiceStartups(r: Pick<InvestorRow, "early_startups" | "voice_startups">): string[] {
  const seen = new Map<string, string>();
  for (const s of [...(r.early_startups ?? []), ...(r.voice_startups ?? [])]) if (!seen.has(s.toLowerCase())) seen.set(s.toLowerCase(), s);
  return [...seen.values()];
}

export const CSV_HEADER = [
  "name", "contact names", "type", "stage", "AI", "B2B", "geography", "geography note", "country", "check size", "leads rounds", "verticals",
  "early deals", "voice AI", "voice AI startups backed", "fit status", "fit reason", "check status", "website", "LinkedIn", "apply link", "sources", "founder notes",
];

/** toCsv puts an apostrophe before = + - @, so a spreadsheet does not run a cell as a formula. */
export function investorsCsv(rows: readonly InvestorRow[]): string {
  const list = (v: string[] | null) => (v ?? []).join("; ");
  return toCsv([
    CSV_HEADER,
    ...rows.map((r) => [
      r.name, list(r.contact_names), r.type ? label(r.type) : NOT_STATED, stageText(r), aiText(r), b2bText(r), geographyText(r), r.geo_note,
      r.country, r.check_size ?? NOT_STATED, r.leads_rounds ?? NOT_STATED, list(r.verticals), r.early_deal_count === null ? "" : String(r.early_deal_count),
      label(r.voice_ai), voiceStartups(r).join("; "), label(r.fit_status), r.fit_reason, label(r.check_status), r.website, r.linkedin_url, r.apply_url,
      list(r.directory_source), r.founder_notes,
    ]),
  ]);
}
