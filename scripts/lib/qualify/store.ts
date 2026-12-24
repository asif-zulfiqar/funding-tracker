// Database reads and writes for npm run import:early, qualify and export:fit (secret-key
// client). Known values are never overwritten: details only fill nulls.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { FitStatus } from "../../../shared/constants.ts";
import { fillNulls } from "../collect/dedupe.ts";
import type { SavedEarly } from "./early.ts";
import type { QualifyResult } from "./qualify-firm.ts";

const PAGE = 1000;
export const FIT_MIGRATION = "20261225000100_investor_fit.sql";

async function selectAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, what: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw new Error(`${what}: ${error.message}. Run migration ${FIT_MIGRATION}.`);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

export function loadInvestorsForEarly(db: SupabaseClient): Promise<SavedEarly[]> {
  return selectAll<SavedEarly>(
    (from, to) =>
      db
        .from("investors")
        .select("id, normalized_name, type, country, website, early_startups, early_deal_count, last_early_deal, sector_note, geo_note, apply_url")
        .order("id")
        .range(from, to),
    "read investors",
  );
}

export interface QualifyCandidate {
  id: string;
  name: string;
  type: string | null;
  country: string | null;
  website: string | null;
  invests_in: string[] | null;
  early_deal_count: number;
}

/** Investors with early deals not qualified yet, most deals first (a stopped run resumes). */
export function loadQualifyCandidates(db: SupabaseClient): Promise<QualifyCandidate[]> {
  return selectAll<QualifyCandidate>(
    (from, to) =>
      db
        .from("investors")
        .select("id, name, type, country, website, invests_in, early_deal_count")
        .gt("early_deal_count", 0)
        .eq("fit_status", "unchecked")
        .order("early_deal_count", { ascending: false })
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    "load investors to qualify",
  );
}

export interface SavedFit {
  stages: string[] | null;
  ai_focus: string | null;
  b2b: string | null;
  geo_scope: string | null;
  geo_note: string | null;
  apply_url: string | null;
}

/** The update after qualify: the fit columns, plus details that fill nulls only. */
export function buildFitPatch(saved: SavedFit, result: QualifyResult): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    fit_status: result.status,
    fit_reason: result.reason,
    fit_evidence: result.evidence,
    fit_checked_at: result.checkedAt,
  };
  if (result.fields) Object.assign(patch, fillNulls(saved as unknown as Record<string, unknown>, result.fields as unknown as Record<string, unknown>));
  return patch;
}

export async function saveFit(db: SupabaseClient, id: string, result: QualifyResult): Promise<void> {
  const { data, error } = await db.from("investors").select("stages, ai_focus, b2b, geo_scope, geo_note, apply_url").eq("id", id).single();
  if (error) throw new Error(`read investor: ${error.message}`);
  const update = await db.from("investors").update(buildFitPatch(data as SavedFit, result)).eq("id", id).eq("fit_status", "unchecked");
  if (update.error) throw new Error(`save fit: ${update.error.message}`);
}

export interface FitRow {
  name: string;
  type: string | null;
  country: string | null;
  website: string | null;
  apply_url: string | null;
  stages: string[] | null;
  ai_focus: string | null;
  b2b: string | null;
  geo_scope: string | null;
  geo_note: string | null;
  early_deal_count: number | null;
  early_startups: string[] | null;
  last_early_deal: string | null;
  fit_status: FitStatus;
  fit_reason: string | null;
  fit_evidence: unknown;
}

/** fit and review only: not_fit is never exported. */
export function loadFitInvestors(db: SupabaseClient): Promise<FitRow[]> {
  return selectAll<FitRow>(
    (from, to) =>
      db
        .from("investors")
        .select("name, type, country, website, apply_url, stages, ai_focus, b2b, geo_scope, geo_note, early_deal_count, early_startups, last_early_deal, fit_status, fit_reason, fit_evidence")
        .in("fit_status", ["fit", "review"])
        .order("name", { ascending: true })
        .range(from, to),
    "load fit investors",
  );
}
