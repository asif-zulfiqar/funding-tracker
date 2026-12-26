// npm run stats and npm run export:all: what every saved investor has and where it came
// from. Pure functions, so they can be tested.

import type { CheckStatus, FitStatus } from "../../constants.ts";
import { readClaims, rowValue } from "./claims.ts";

export const ALL_EXPORT_FILE = "data/investors-all.csv";

export interface ReportRow {
  name: string;
  type: string | null;
  country: string | null;
  website: string | null;
  linkedin_url: string | null;
  contact_url: string | null;
  portfolio_url: string | null;
  apply_url: string | null;
  contact_names: string[] | null;
  stages: string[] | null;
  focus: string[] | null;
  verticals: string[] | null;
  check_size: string | null;
  leads_rounds: string | null;
  cold_investments: string | null;
  founder_notes: string | null;
  invests_in: string[] | null;
  last_investment: string | null;
  sector_note: string | null;
  geo_scope: string | null;
  geo_note: string | null;
  ai_focus: string | null;
  b2b: string | null;
  early_deal_count: number | null;
  early_startups: string[] | null;
  last_early_deal: string | null;
  voice_ai: string | null;
  voice_startups: string[] | null;
  voice_evidence: unknown;
  directory_source: string[] | null;
  directory_data: unknown;
  source_url: string | null;
  status: string;
  check_status: CheckStatus;
  check_reason: string | null;
  fit_status: FitStatus;
  fit_reason: string | null;
  created_at: string;
}

export const REPORT_COLUMNS =
  "name, type, country, website, linkedin_url, contact_url, portfolio_url, apply_url, contact_names, stages, focus, verticals, check_size, leads_rounds, cold_investments, founder_notes, invests_in, last_investment, sector_note, geo_scope, geo_note, ai_focus, b2b, early_deal_count, early_startups, last_early_deal, voice_ai, voice_startups, voice_evidence, directory_source, directory_data, source_url, status, check_status, check_reason, fit_status, fit_reason, created_at";

/** Where an investor came from: investor lists by name, and the imports that leave a trace. */
export function investorSources(r: Pick<ReportRow, "directory_source" | "source_url" | "early_deal_count" | "early_startups" | "voice_evidence">): string[] {
  const out = [...(r.directory_source ?? [])];
  if (r.source_url?.startsWith("https://adviserinfo.sec.gov/")) out.push("SEC record");
  if (r.early_deal_count !== null || r.early_startups?.length) out.push("Early-stage investors file");
  if (Array.isArray(r.voice_evidence) && r.voice_evidence.some((e) => (e as { kind?: unknown } | null)?.kind === "deal")) out.push("Voice AI deals file");
  return out.length > 0 ? out : ["Web search or own list"];
}

/** Each point as the website says it, else as a list says it, with the origin; "" when not stated. */
export function investorPoints(r: ReportRow) {
  const claims = readClaims(r.directory_data);
  const stated = (v: string | null) => (v && v !== "not_stated" ? `${v} (website)` : "");
  return {
    stage: (r.stages ?? []).join("; ") || (claims.early ? "early stage (list)" : ""),
    ai: stated(r.ai_focus) || ((r.early_deal_count ?? 0) > 0 || r.voice_ai === "yes" ? "yes (voice AI)" : claims.ai ? "yes (list)" : ""),
    b2b: stated(r.b2b) || (claims.b2b ? "yes (list)" : ""),
    geography: stated(r.geo_scope) || (claims.geography ? `${claims.geography.value} (list)` : ""),
  };
}

export interface Stats {
  total: number;
  by: { title: string; counts: [string, number][] }[];
  have: [string, number][];
}

const TOP_COUNTRIES = 15;

export function buildStats(rows: readonly ReportRow[]): Stats {
  const count = (values: readonly string[]): [string, number][] => {
    const m = new Map<string, number>();
    for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const points = rows.map(investorPoints);
  const countries = count(rows.flatMap((r) => (r.country ? [r.country] : [])));
  const others = countries.slice(TOP_COUNTRIES).reduce((a, [, c]) => a + c, 0);
  return {
    total: rows.length,
    by: [
      { title: "Type", counts: count(rows.map((r) => r.type ?? "not set")) },
      { title: "Source (an investor can have several)", counts: count(rows.flatMap(investorSources)) },
      {
        title: `Country (top ${TOP_COUNTRIES})`,
        counts: [
          ...countries.slice(0, TOP_COUNTRIES),
          ...(others ? [["other countries", others] as [string, number]] : []),
          ["not known", rows.filter((r) => !r.country).length],
        ],
      },
      { title: "check_status", counts: count(rows.map((r) => r.check_status)) },
      { title: "fit_status", counts: count(rows.map((r) => r.fit_status)) },
    ],
    have: [
      ["website", rows.filter((r) => r.website).length],
      ["stage", points.filter((p) => p.stage).length],
      ["AI", points.filter((p) => p.ai).length],
      ["B2B", points.filter((p) => p.b2b).length],
      ["geography", points.filter((p) => p.geography).length],
      ["check size", rows.filter((r) => r.check_size).length],
    ],
  };
}

export const ALL_EXPORT_HEADER = [
  "name", "type", "country", "city", "state", "website", "LinkedIn", "contact names", "job title", "company", "apply link", "contact page",
  "portfolio page", "stages", "AI", "B2B", "geography", "geography note", "verticals", "focus", "sector note", "check size", "leads rounds",
  "cold investments", "founder notes", "invests in", "last investment", "early deals", "early startups", "last early deal", "voice AI",
  "voice startups", "source", "source link", "review status", "check_status", "check reason", "fit_status", "fit reason", "added",
];

const FIT_ORDER: Record<string, number> = { fit: 0, likely: 1, review: 2, unchecked: 3, not_fit: 4 };

/** Every investor: fit first, then likely, review, unchecked, not_fit; then most early deals, then name. */
export function buildAllExportRows(rows: readonly ReportRow[]): string[][] {
  const list = (v: string[] | null) => (v ?? []).join("; ");
  const sorted = [...rows].sort(
    (a, b) =>
      (FIT_ORDER[a.fit_status] ?? 9) - (FIT_ORDER[b.fit_status] ?? 9) ||
      (b.early_deal_count ?? 0) - (a.early_deal_count ?? 0) ||
      a.name.localeCompare(b.name),
  );
  return [
    ALL_EXPORT_HEADER,
    ...sorted.map((r) => {
      const p = investorPoints(r);
      const from = (...headers: string[]) => rowValue(r.directory_data, headers) ?? "";
      return [
        r.name, r.type ?? "", r.country ?? "", from("City"), from("State"), r.website ?? "", r.linkedin_url ?? "", list(r.contact_names),
        from("Title"), from("Company Name for Emails"), r.apply_url ?? "", r.contact_url ?? "", r.portfolio_url ?? "",
        p.stage, p.ai, p.b2b, p.geography, r.geo_note ?? "", list(r.verticals), list(r.focus), r.sector_note ?? "", r.check_size ?? "",
        r.leads_rounds ?? "", r.cold_investments ?? "", r.founder_notes ?? "", list(r.invests_in), r.last_investment ?? "",
        r.early_deal_count === null ? "" : String(r.early_deal_count), list(r.early_startups), r.last_early_deal ?? "", r.voice_ai ?? "",
        list(r.voice_startups), investorSources(r).join("; "), r.source_url ?? "", r.status, r.check_status, r.check_reason ?? "",
        r.fit_status, r.fit_reason ?? "", r.created_at.slice(0, 10),
      ];
    }),
  ];
}
