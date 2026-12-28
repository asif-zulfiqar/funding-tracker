// Database reads for the dashboard, always with the logged-in user's client.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { COUNTRIES, KNOWN_SOURCES } from "../../../shared/constants.ts";
import { isPlainObject } from "../../../shared/lib/collect/json.ts";
import { readClaims } from "../../../shared/lib/directory/claims.ts";
import { COUNTRY_NAMES } from "../../../shared/lib/directory/countries.ts";
import { investorSources } from "../../../shared/lib/directory/report.ts";
import { countryName, label, PAGE_SIZE, REQUIREMENTS, SORTS, viewConditions, type Condition, type Option, type View } from "./filters.ts";
import { ROW_COLUMNS, type InvestorRow } from "./rows.ts";

const VIEW = "investor_search";
const VIEW_MIGRATION = "20261228000100_investor_fit_scan.sql";
const DB_PAGE = 1000; // Supabase returns at most 1000 rows per request

/** A database error in words the owner can act on. */
export function dbProblem(error: { message: string; code?: string }): string {
  if (error.code === "PGRST205" || error.code === "42P01") return `The database view is missing. Run the migration ${VIEW_MIGRATION} in Supabase.`;
  return `The database did not answer as expected: ${error.message || error.code || "no connection"}`;
}

function rowsQuery(db: SupabaseClient, conditions: readonly Condition[], columns: string, count: boolean, head = false) {
  let query = db.from(VIEW).select(columns, { ...(count ? { count: "exact" as const } : {}), head });
  for (const c of conditions) query = "or" in c ? query.or(c.or) : query.filter(c.column, c.operator, c.value);
  return query;
}

function sorted(db: SupabaseClient, view: View, count: boolean) {
  let query = rowsQuery(db, viewConditions(view), ROW_COLUMNS, count);
  if (view.sort) query = query.order(SORTS[view.sort], { ascending: !view.desc, nullsFirst: false });
  // Default order, also behind a chosen column: fit, likely, then B2B shown, then most early deals.
  return query
    .order("fit_rank")
    .order("b2b_shown", { ascending: false })
    .order("deals", { ascending: false })
    .order("name")
    .order("id");
}

export interface Counts {
  total: number;
  requirements: number;
  fit: number;
  likely: number;
}

export interface DashboardData {
  counts: Counts;
  rows: InvestorRow[];
  matches: number;
  view: View;
  countries: Option[];
  sources: string[];
}

export async function loadDashboard(db: SupabaseClient, view: View): Promise<{ ok: true; data: DashboardData } | { ok: false; problem: string }> {
  const base = () => db.from("investors").select("id", { count: "exact", head: true });
  const [total, requirements, fit, likely, first, sources] = await Promise.all([
    base(),
    // A plain request, not a head one, so that an error comes back with its reason.
    rowsQuery(db, REQUIREMENTS, "id", true).limit(1),
    base().eq("fit_status", "fit"),
    base().eq("fit_status", "likely"),
    pageRows(db, view),
    loadSources(db),
  ]);
  const error = first.error ?? requirements.error ?? total.error ?? fit.error ?? likely.error;
  if (error) return { ok: false, problem: dbProblem(error) };
  return {
    ok: true,
    data: {
      counts: { total: total.count ?? 0, requirements: requirements.count ?? 0, fit: fit.count ?? 0, likely: likely.count ?? 0 },
      rows: (first.data ?? []) as unknown as InvestorRow[],
      matches: first.count ?? 0,
      view: first.view,
      countries: countryOptions(),
      sources,
    },
  };
}

async function pageRows(db: SupabaseClient, view: View) {
  const from = (view.page - 1) * PAGE_SIZE;
  const result = await sorted(db, view, true).range(from, from + PAGE_SIZE - 1);
  // PGRST103: the page is past the end (an old link, or fewer rows now). Show the first page.
  if (result.error?.code === "PGRST103" && view.page > 1) {
    const again = { ...view, page: 1 };
    return { ...(await sorted(db, again, true).range(0, PAGE_SIZE - 1)), view: again };
  }
  return { ...result, view };
}

/** The investor lists in the database: the known ones, plus any other name still found. */
export async function loadSources(db: SupabaseClient): Promise<string[]> {
  const seen: string[] = [...KNOWN_SOURCES];
  for (let i = 0; i < 20; i++) {
    const list = seen.map((s) => `"${s.replace(/[\\"]/g, "\\$&")}"`).join(",");
    const { data, error } = await db
      .from("investors").select("directory_source").not("directory_source", "is", null).not("directory_source", "cd", `{${list}}`).limit(1);
    const more = error ? [] : ((data?.[0]?.directory_source ?? []) as string[]).filter((s) => !seen.includes(s));
    if (more.length === 0) break;
    seen.push(...more);
  }
  return seen;
}

/** Our eight countries first, then every other one by name. */
function countryOptions(): Option[] {
  const ours: string[] = COUNTRIES.map((c) => c.code);
  const others = [...new Set(COUNTRY_NAMES.values())].filter((c) => !ours.includes(c));
  const named = (codes: string[]) => codes.map((value) => ({ value, label: countryName(value) ?? value }));
  return [...named(ours), ...named(others).sort((a, b) => a.label.localeCompare(b.label, "en"))];
}

/** Every row that matches, for the CSV. */
export async function loadAllRows(db: SupabaseClient, view: View): Promise<InvestorRow[]> {
  const rows: InvestorRow[] = [];
  for (let from = 0; ; from += DB_PAGE) {
    const { data, error } = await sorted(db, view, false).range(from, from + DB_PAGE - 1);
    if (error) throw new Error(dbProblem(error));
    rows.push(...((data ?? []) as unknown as InvestorRow[]));
    if ((data ?? []).length < DB_PAGE) return rows;
  }
}

export interface Proof {
  point: string;
  value: string;
  quote: string | null;
  url: string | null;
}

export interface InvestorDetails {
  row: InvestorRow;
  /** Other known facts, only the ones that have a value. */
  facts: { label: string; value: string }[];
  links: { label: string; url: string }[];
  sources: string[];
  proofs: Proof[];
  /** What investor lists say: claims, not checked on the investor's website. */
  claims: Proof[];
  /** Sentences npm run scan:fit found on its website with phrase rules, not checked by AI. */
  scanned: Proof[];
  scannedAt: string | null;
  siteProblem: string | null;
  fitCheckedAt: string | null;
  /** Why this investor cannot be enriched, or null. */
  noEnrich: string | null;
}

const EXTRA =
  "focus, invests_in, last_investment, last_early_deal, sector_note, cold_investments, contact_url, portfolio_url, source_url, status, check_reason, check_evidence, checked_at, voice_evidence, fit_evidence, fit_checked_at, fit_scan, fit_scanned_at, directory_data";

const POINT_LABELS: Record<string, string> = {
  stages: "Stages", ai_focus: "AI", b2b: "B2B", geo_scope: "Geography", geo_note: "Where it invests", apply_url: "Apply link",
  check_size: "Check size", leads_rounds: "Leads rounds", verticals: "Verticals", is_this_firm: "Is this firm", invests_in_startups: "Invests in startups",
  base_country: "Country", invests_in: "Invests in", focus: "Focus", latest_investment: "Latest investment",
};

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const webUrl = (v: unknown): string | null => (typeof v === "string" && /^https?:\/\//i.test(v) ? v : null);
const valueText = (v: unknown): string => {
  if (Array.isArray(v)) return v.map(valueText).join(", ");
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return typeof v === "string" ? label(v) : "";
};

function quoteProofs(evidence: unknown): Proof[] {
  const quotes = isPlainObject(evidence) && isPlainObject(evidence.quotes) ? evidence.quotes : {};
  return Object.entries(quotes).flatMap(([key, q]) =>
    isPlainObject(q) && text(q.quote) ? [{ point: POINT_LABELS[key] ?? key, value: valueText(q.value), quote: text(q.quote), url: webUrl(q.page_url) }] : [],
  );
}

function voiceProofs(evidence: unknown): Proof[] {
  return (Array.isArray(evidence) ? evidence : []).flatMap((e): Proof[] => {
    if (!isPlainObject(e)) return [];
    if (e.kind === "deal") {
      return [{ point: "Voice AI deal", value: [e.startup, e.stage, e.date].map(text).filter(Boolean).join(", "), quote: null, url: webUrl(e.source_url) }];
    }
    if (e.kind === "website") {
      return [{ point: "Voice AI on its website", value: text(e.startup) ?? text(e.phrase) ?? "", quote: text(e.snippet), url: webUrl(e.page_url) }];
    }
    return [];
  });
}

/** Why "Enrich with AI" does not apply. The same investors npm run qualify leaves out. */
export function enrichBlock(r: { type: string | null; website: string | null }): string | null {
  if (r.type === "angel") return "Angels are people: only a firm's own website is read.";
  if (!r.website) return "No website is saved for this investor.";
  return null;
}

export async function loadDetails(db: SupabaseClient, id: string): Promise<InvestorDetails | null> {
  const [main, extra] = await Promise.all([
    db.from(VIEW).select(ROW_COLUMNS).eq("id", id).maybeSingle(),
    db.from("investors").select(EXTRA).eq("id", id).maybeSingle(),
  ]);
  const error = main.error ?? extra.error;
  if (error) throw new Error(dbProblem(error));
  if (!main.data || !extra.data) return null;
  const row = main.data as unknown as InvestorRow;
  const x = extra.data as unknown as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) && v.length > 0 ? v.join(", ") : null);
  const facts: [string, string | null][] = [
    ["Focus", list(x.focus)],
    ["Sector note", text(x.sector_note)],
    ["Invests in", Array.isArray(x.invests_in) ? list(x.invests_in.map((c) => countryName(String(c)) ?? c)) : null],
    ["Last investment", text(x.last_investment)],
    ["Last early deal", text(x.last_early_deal)],
    ["Cold investments made", text(x.cold_investments)],
    ["Check reason", text(x.check_reason)],
    ["Checked", text(x.checked_at)?.slice(0, 10) ?? null],
    ["Review status", valueText(x.status)],
  ];
  const links: [string, unknown][] = [["Contact page", x.contact_url], ["Portfolio", x.portfolio_url], ["Source record", x.source_url]];
  const claims = readClaims(x.directory_data);
  const claim = (point: string, c: { value: string; from: string; text: string } | null): Proof[] =>
    c ? [{ point, value: `${label(c.value)} (${c.from})`, quote: c.text, url: null }] : [];
  return {
    row,
    facts: facts.flatMap(([l, value]) => (value ? [{ label: l, value }] : [])),
    links: links.flatMap(([l, u]) => { const url = webUrl(u); return url ? [{ label: l, url }] : []; }),
    sources: investorSources({
      directory_source: row.directory_source, source_url: text(x.source_url), early_deal_count: row.early_deal_count,
      early_startups: row.early_startups, voice_evidence: x.voice_evidence,
    }),
    proofs: [...quoteProofs(x.fit_evidence), ...quoteProofs(x.check_evidence), ...voiceProofs(x.voice_evidence)],
    claims: [...claim("Early stage", claims.early), ...claim("AI", claims.ai), ...claim("B2B", claims.b2b), ...claim("Geography", claims.geography)],
    scanned: quoteProofs(x.fit_scan),
    scannedAt: text(x.fit_scanned_at),
    siteProblem: isPlainObject(x.fit_evidence) ? text(x.fit_evidence.site_problem) : null,
    fitCheckedAt: text(x.fit_checked_at),
    noEnrich: enrichBlock(row),
  };
}
