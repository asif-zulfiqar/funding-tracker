// Database reads and writes for npm run import:early, qualify and export:fit (secret-key
// client). Known values are never overwritten: details only fill nulls.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { FitStatus } from "../../constants.ts";
import { fillNulls } from "../collect/dedupe.ts";
import { isPlainObject } from "../collect/json.ts";
import { readClaims } from "../directory/claims.ts";
import { readScan, redecideFit, scanStillCounts, type Redecided } from "./decide.ts";
import type { SavedEarly } from "./early.ts";
import type { QualifyResult } from "./qualify-firm.ts";

const PAGE = 1000;
export const FIT_MIGRATION = "20261225000100_investor_fit.sql";
export const SCAN_MIGRATION = "20261228000100_investor_fit_scan.sql";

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
  early_deal_count: number | null;
  ai_focus: string | null;
  b2b: string | null;
  directory_data: unknown;
  fit_scan: unknown;
  created_at: string;
  fit_status: FitStatus;
  fit_checked_at: string | null;
}

/**
 * The investors to qualify, in order: those with an early deal, or that an investor list or
 * npm run scan:fit calls early stage. First those where scan:fit found early stage, AI and B2B
 * together, then those with AI and B2B shown, then most early deals, then the oldest. With recheck: the oldest check first.
 */
export function orderCandidates(rows: readonly QualifyCandidate[], recheck = false): QualifyCandidate[] {
  const time = (t: string | null) => (t ? Date.parse(t) : 0);
  return rows
    .map((row) => {
      const claims = readClaims(row.directory_data);
      const scan = readScan(row.fit_scan);
      const scanEarly = scan?.stages?.value.some((s) => s === "pre_seed" || s === "seed") ?? false;
      const scanB2b = scan?.b2b?.value === "yes";
      const deals = row.early_deal_count ?? 0;
      const ai = deals > 0 || row.ai_focus === "yes" || !!scan?.aiFocus || claims.ai !== null;
      const b2b = row.b2b === "yes" || scanB2b || claims.b2b !== null;
      const first = scanEarly && scan?.aiFocus && scanB2b ? 0 : ai && b2b ? 1 : 2;
      return { row, deals, candidate: deals > 0 || scanEarly || claims.early !== null, first };
    })
    .filter((x) => x.candidate)
    .sort(
      (a, b) =>
        (recheck ? time(a.row.fit_checked_at) - time(b.row.fit_checked_at) : 0) ||
        a.first - b.first || b.deals - a.deals || time(a.row.created_at) - time(b.row.created_at) || a.row.id.localeCompare(b.row.id),
    )
    .map((x) => x.row);
}

/** Stops before any work when a migration was not run yet: the newest one adds these columns. */
export async function requireFitMigrations(db: SupabaseClient): Promise<void> {
  const { error } = await db.from("investors").select("directory_source, fit_scanned_at, fit_scan").limit(1);
  if (error) throw new Error(`the database is not ready: ${error.message}. Run every migration up to ${SCAN_MIGRATION}.`);
}

/**
 * Investors to read. Normally those not qualified yet (a stopped run resumes), also when
 * scan:fit already gave them a status: only qualify sets fit_checked_at. With recheck:
 * those already checked, the oldest check first, so a stopped recheck goes on with the ones it
 * did not reach.
 */
export async function loadQualifyCandidates(db: SupabaseClient, recheck = false): Promise<QualifyCandidate[]> {
  const rows = await selectAll<QualifyCandidate>(
    (from, to) => {
      const base = db
        .from("investors")
        .select("id, name, type, country, website, invests_in, early_deal_count, ai_focus, b2b, directory_data, fit_scan, created_at, fit_status, fit_checked_at")
        .or("early_deal_count.gt.0,directory_data.not.is.null,fit_scan.not.is.null");
      const query = recheck
        ? base.neq("fit_status", "unchecked").not("fit_checked_at", "is", null)
        : base.or("fit_status.eq.unchecked,fit_checked_at.is.null");
      return query.order("id", { ascending: true }).range(from, to);
    },
    "load investors to qualify",
  );
  return orderCandidates(rows, recheck);
}

export interface SavedFit {
  stages: string[] | null;
  ai_focus: string | null;
  b2b: string | null;
  geo_scope: string | null;
  geo_note: string | null;
  apply_url: string | null;
  check_size: string | null;
  leads_rounds: string | null;
  verticals: string[] | null;
  fit_status: FitStatus;
  fit_reason: string | null;
  fit_evidence: unknown;
  early_deal_count: number | null;
  directory_data?: unknown;
  fit_scan?: unknown;
}

/** The update after qualify: the fit columns, plus details that fill nulls only ("not_stated" counts as empty). */
export function buildFitPatch(saved: Omit<SavedFit, "fit_status" | "fit_reason" | "fit_evidence" | "early_deal_count" | "directory_data" | "fit_scan">, result: QualifyResult): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    fit_status: result.status,
    fit_reason: result.reason,
    fit_evidence: result.evidence,
    fit_checked_at: result.checkedAt,
  };
  // The site refuses automated reading now: nothing scan:fit read there is kept.
  if (!scanStillCounts(result.evidence.site_problem)) patch.fit_scan = null;
  if (result.fields) {
    const known: Record<string, unknown> = Object.fromEntries(Object.entries(saved).map(([k, v]) => [k, v === "not_stated" ? null : v]));
    Object.assign(patch, fillNulls(known, result.fields as unknown as Record<string, unknown>));
  }
  return patch;
}

/**
 * On a recheck, a site that did not open this time does not replace an earlier good reading:
 * the saved evidence is kept and only decided again. Null when the new result should be saved.
 */
export function keptReading(saved: SavedFit, result: QualifyResult): Redecided | null {
  if (!result.temporary || saved.fit_status === "unchecked" || !isPlainObject(saved.fit_evidence)) return null;
  const again = redecideFit(saved);
  return again && again.evidence.site_problem === null ? again : null;
}

/** Saves one result. fromStatus: the status it was loaded with, so a change made meanwhile is kept. */
export async function saveFit(db: SupabaseClient, id: string, fromStatus: FitStatus, result: QualifyResult): Promise<{ status: Redecided["status"]; reason: string; kept: boolean }> {
  const { data, error } = await db
    .from("investors")
    .select("stages, ai_focus, b2b, geo_scope, geo_note, apply_url, check_size, leads_rounds, verticals, fit_status, fit_reason, fit_evidence, early_deal_count, directory_data, fit_scan")
    .eq("id", id)
    .single();
  if (error) throw new Error(`read investor: ${error.message}`);
  const saved = data as SavedFit;
  const kept = keptReading(saved, result);
  const { stages, ai_focus, b2b, geo_scope, geo_note, apply_url, check_size, leads_rounds, verticals } = saved;
  const patch = kept
    ? { fit_status: kept.status, fit_reason: kept.reason, fit_evidence: kept.evidence, fit_checked_at: result.checkedAt }
    : buildFitPatch({ stages, ai_focus, b2b, geo_scope, geo_note, apply_url, check_size, leads_rounds, verticals }, result);
  const update = await db.from("investors").update(patch).eq("id", id).eq("fit_status", fromStatus);
  if (update.error) throw new Error(`save fit: ${update.error.message}`);
  return kept ? { status: kept.status, reason: kept.reason, kept: true } : { status: result.status, reason: result.reason, kept: false };
}

export interface RedecideRow {
  id: string;
  name: string;
  country: string | null;
  invests_in: string[] | null;
  early_deal_count: number | null;
  directory_data: unknown;
  fit_scan: unknown;
  fit_status: FitStatus;
  fit_reason: string | null;
  fit_evidence: unknown;
}

/** Every investor already checked by qualify, for --redecide. */
export function loadRedecideRows(db: SupabaseClient): Promise<RedecideRow[]> {
  return selectAll<RedecideRow>(
    (from, to) =>
      db
        .from("investors")
        .select("id, name, country, invests_in, early_deal_count, directory_data, fit_scan, fit_status, fit_reason, fit_evidence")
        .neq("fit_status", "unchecked")
        .not("fit_checked_at", "is", null)
        .order("id", { ascending: true })
        .range(from, to),
    "load checked investors",
  );
}

/** Saves a new decision from saved evidence. fit_checked_at stays: the website was not read again. */
export async function saveRedecided(db: SupabaseClient, row: RedecideRow, d: Redecided): Promise<void> {
  const { error } = await db
    .from("investors")
    .update({ fit_status: d.status, fit_reason: d.reason, fit_evidence: d.evidence })
    .eq("id", row.id)
    .eq("fit_status", row.fit_status);
  if (error) throw new Error(`save fit: ${error.message}`);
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
  fit_scan: unknown;
}

/** fit, likely and review only: not_fit is never exported. */
export function loadFitInvestors(db: SupabaseClient): Promise<FitRow[]> {
  return selectAll<FitRow>(
    (from, to) =>
      db
        .from("investors")
        .select("name, type, country, website, apply_url, stages, ai_focus, b2b, geo_scope, geo_note, early_deal_count, early_startups, last_early_deal, fit_status, fit_reason, fit_evidence, fit_scan")
        .in("fit_status", ["fit", "likely", "review"])
        .order("name", { ascending: true })
        .range(from, to),
    "load fit investors",
  );
}
