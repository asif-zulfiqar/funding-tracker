// The fit decision, made in code from verified quotes and the early deals (never by the AI).
// - Early stage: a website quote names pre-seed or seed, or an early deal, or an investor list.
// - AI: a website quote, or an early deal (all our early deals are voice AI startups), or a list.
// - B2B and geography: a verified website quote, or an investor list.
// - npm run scan:fit finds the same points with phrase rules, without AI. They count after
//   AI-read website quotes and early deals, and before lists. From them alone: likely at most.
// The website always comes first: a list only counts where the website does not say.
// Results:
// - not_fit: a quote says consumer only, only Series A or later, or limited to one region, or
//   a list's Geography column names exactly one state, country or region.
// - fit: early stage, AI, B2B and geography (global or several regions) all shown.
// - likely: early stage and AI shown, but B2B and/or geography not stated, or website not read.
// - review: everything else, with the missing points in the reason.
// Each point keeps where it came from (PointSource). "Not stated" is never treated as yes.

import { INVESTOR_STAGES, type FitStatus, type InvestorStage } from "../../constants.ts";
import { isPlainObject } from "../collect/json.ts";
import { readClaims, type DirectoryClaims } from "../directory/claims.ts";
import type { CheckedFit } from "./answers.ts";

const EARLY = new Set(["pre_seed", "seed"]);

/** The source name of points found by npm run scan:fit. */
export const SCAN_SOURCE = "website text (not AI-checked)";
/** Where a point came from; null when it is not stated. */
export type PointSource = "website" | "deal" | typeof SCAN_SOURCE | "directory" | null;
export interface FitPoint<V extends string> {
  value: V;
  source: PointSource;
}

export interface FitChecks {
  early_stage: FitPoint<"yes" | "later_only" | "not_stated">;
  ai: FitPoint<"yes" | "not_stated">;
  b2b: FitPoint<"yes" | "consumer_only" | "not_stated">;
  geography: FitPoint<"global" | "multi_region" | "limited" | "not_stated">;
}

export interface FitDecision {
  status: Exclude<FitStatus, "unchecked">;
  reason: string;
  checks: FitChecks;
}

/** The answers the decision needs. */
export type FitAnswers = Pick<CheckedFit, "stages" | "aiFocus" | "b2b" | "geoScope" | "geoNote">;

const short = (quote: string) => (quote.length > 120 ? `${quote.slice(0, 117)}...` : quote);
const isEarly = (a: FitAnswers | null) => a?.stages?.value.some((s) => EARLY.has(s)) ?? false;

/**
 * False when robots.txt, the terms or a block now refuse the site: then what npm run scan:fit
 * read there earlier is not used either. A site that only did not open keeps it.
 */
export const scanStillCounts = (siteProblem: string | null): boolean =>
  siteProblem === null || /site did not open|no readable text|not valid JSON/.test(siteProblem);

/** siteProblem: why the website could not be read (then the answers are not used). */
export function decideFit(input: {
  answers: FitAnswers | null;
  earlyDealCount: number;
  siteProblem: string | null;
  /** What npm run scan:fit found (readScan). */
  scan?: FitAnswers | null;
  /** What investor lists say (investors.directory_data). */
  directory?: DirectoryClaims | null;
}): FitDecision {
  const dir = input.directory ?? null;
  const a = input.siteProblem ? null : input.answers;
  const scan = scanStillCounts(input.siteProblem) ? (input.scan ?? null) : null;
  const scanOnly = !input.answers && !input.siteProblem && scan !== null;
  const notRead = a || scanOnly ? null : `website not read: ${input.siteProblem ?? "no answer"}`;
  const hasDeal = input.earlyDealCount > 0;
  const stagesEarly = isEarly(a);
  const laterOnly = !!a?.stages && a.stages.only && !stagesEarly;
  const fromDeal = { value: "yes", source: "deal" } as const;
  const notStated = { value: "not_stated", source: null } as const;
  const fromList = (point: { value: "yes" } | null | undefined) => (point ? ({ value: "yes", source: "directory" } as const) : notStated);
  const scanLaterOnly = !!scan?.stages?.only && !isEarly(scan);
  const fromScan = { value: "yes", source: SCAN_SOURCE } as const;
  const checks: FitChecks = {
    early_stage: laterOnly ? { value: "later_only", source: "website" }
      : stagesEarly ? { value: "yes", source: "website" }
      : hasDeal ? fromDeal
      : scanLaterOnly ? { value: "later_only", source: SCAN_SOURCE }
      : isEarly(scan) ? fromScan : fromList(dir?.early),
    ai: a?.aiFocus ? { value: "yes", source: "website" } : hasDeal ? fromDeal : scan?.aiFocus ? fromScan : fromList(dir?.ai),
    b2b: a?.b2b ? { value: a.b2b.value, source: "website" } : scan?.b2b ? { value: scan.b2b.value, source: SCAN_SOURCE } : fromList(dir?.b2b),
    geography: a?.geoScope ? { value: a.geoScope.value, source: "website" }
      : scan?.geoScope ? { value: scan.geoScope.value, source: SCAN_SOURCE }
      : dir?.geography ? { value: dir.geography.value, source: "directory" } : notStated,
  };

  const notFit: string[] = [];
  const inText = `, ${SCAN_SOURCE}`;
  if (a?.b2b?.value === "consumer_only") notFit.push(`consumer only ("${short(a.b2b.quote)}")`);
  else if (checks.b2b.value === "consumer_only" && scan?.b2b) notFit.push(`consumer only ("${short(scan.b2b.quote)}"${inText})`);
  if (laterOnly && a?.stages) notFit.push(`only Series A or later ("${short(a.stages.quote)}")`);
  else if (checks.early_stage.value === "later_only" && scan?.stages) notFit.push(`only Series A or later ("${short(scan.stages.quote)}"${inText})`);
  if (checks.geography.source === SCAN_SOURCE && checks.geography.value === "limited" && scan?.geoScope) {
    notFit.push(`limited to one region ("${short(scan.geoScope.quote)}"${inText})`);
  } else if (a?.geoScope?.value === "limited") {
    notFit.push(`limited to one region${a.geoNote ? `: ${a.geoNote.value}` : ""} ("${short(a.geoScope.quote)}")`);
  } else if (dir?.geography && checks.geography.source === "directory" && checks.geography.value === "limited") {
    notFit.push(`limited to one region ("${short(dir.geography.text)}" in the ${dir.geography.from} list)`);
  }
  if (notFit.length > 0) return { status: "not_fit", reason: `not fit: ${notFit.join("; ")}`, checks };

  const shown: string[] = [];
  const missing: string[] = [];
  const from = (source: PointSource, list?: string) =>
    source === "deal" ? `from ${input.earlyDealCount} early deal(s)` : source === SCAN_SOURCE ? `in its ${SCAN_SOURCE}` : source === "directory" ? `in the ${list} list` : "on its website";
  if (checks.early_stage.value === "yes") shown.push(`pre-seed/seed ${from(checks.early_stage.source, dir?.early?.from)}`);
  else missing.push("pre-seed or seed not stated");
  if (checks.ai.value === "yes") shown.push(`AI ${from(checks.ai.source, dir?.ai?.from)}`);
  else missing.push("AI not stated");
  const core = missing.length === 0;
  if (checks.b2b.value === "yes") shown.push(`B2B ${from(checks.b2b.source, dir?.b2b?.from)}`);
  else missing.push("B2B not stated");
  if (checks.geography.value === "global") shown.push(`global ${from(checks.geography.source, dir?.geography?.from)}`);
  else if (checks.geography.value === "multi_region") shown.push(`several regions ${from(checks.geography.source, dir?.geography?.from)}`);
  else missing.push("geography not stated");

  // A website the AI did not read is likely at most, whatever the lists say; so is scan:fit alone.
  const scanAlone = Object.values(checks).every((c) => c.source === SCAN_SOURCE);
  const status = missing.length === 0 && a && !scanAlone ? "fit" : core ? "likely" : "review";
  const parts = [...(status === "review" ? [] : shown), ...missing, ...(notRead ? [notRead] : [])];
  return { status, reason: `${status}: ${parts.join("; ")}`, checks };
}

// --- Deciding again from saved evidence (npm run qualify -- --redecide) ---------

const NOT_READ_PREFIX = /^website could not be read: /;

/**
 * Why the website was not read, from saved evidence; null when it was read. Evidence saved
 * before site_problem existed has checks null in that case, and the problem is in the reason.
 */
export function savedSiteProblem(evidence: Record<string, unknown>, reason: string | null): string | null {
  if (typeof evidence.site_problem === "string") return evidence.site_problem;
  if (evidence.site_problem === null || isPlainObject(evidence.checks)) return null;
  return reason?.replace(NOT_READ_PREFIX, "").trim() || "no answer";
}

/** The verified answers in saved evidence. Anything without a known value and a quote is left out. */
export function savedAnswers(evidence: Record<string, unknown>): FitAnswers {
  const quotes = isPlainObject(evidence.quotes) ? evidence.quotes : {};
  const take = <V extends string>(field: string, allowed: readonly V[] | null) => {
    const q = quotes[field];
    if (!isPlainObject(q) || typeof q.quote !== "string" || !q.quote || typeof q.page_url !== "string") return null;
    if (typeof q.value !== "string" || (allowed && !(allowed as readonly string[]).includes(q.value))) return null;
    return { value: q.value as V, quote: q.quote, page_url: q.page_url };
  };
  const s = quotes.stages;
  let stages: FitAnswers["stages"] = null;
  if (isPlainObject(s) && Array.isArray(s.value) && typeof s.quote === "string" && s.quote && typeof s.page_url === "string") {
    const value = s.value.filter((v): v is InvestorStage => (INVESTOR_STAGES as readonly unknown[]).includes(v));
    // Older evidence did not keep "only"; its checks say "later_only" where it counted.
    const oldLaterOnly = isPlainObject(evidence.checks) && evidence.checks.early_stage === "later_only";
    if (value.length > 0) stages = { value, only: s.only === true || oldLaterOnly, quote: s.quote, page_url: s.page_url };
  }
  return {
    stages,
    aiFocus: take("ai_focus", ["yes"]),
    b2b: take("b2b", ["yes", "consumer_only"]),
    geoScope: take("geo_scope", ["global", "multi_region", "limited"]),
    geoNote: take<string>("geo_note", null),
  };
}

/** What npm run scan:fit saved (investors.fit_scan, same shape as fit_evidence), or null. */
export function readScan(fitScan: unknown): FitAnswers | null {
  return isPlainObject(fitScan) ? savedAnswers(fitScan) : null;
}

export interface Redecided {
  status: FitDecision["status"];
  reason: string;
  evidence: Record<string, unknown>;
}

/** The rules applied again to saved evidence; null when there is no usable evidence. No web, no AI. */
export function redecideFit(saved: { fit_evidence: unknown; fit_reason: string | null; early_deal_count: number | null; directory_data?: unknown; fit_scan?: unknown }): Redecided | null {
  if (!isPlainObject(saved.fit_evidence)) return null;
  const old = saved.fit_evidence;
  const siteProblem = savedSiteProblem(old, saved.fit_reason);
  const earlyDealCount = saved.early_deal_count ?? 0;
  const answers = savedAnswers(old);
  const d = decideFit({ answers, earlyDealCount, siteProblem, scan: readScan(saved.fit_scan), directory: readClaims(saved.directory_data) });
  // Keep "only" with the stages quote, so the next --redecide does not need the old checks.
  const quotes = isPlainObject(old.quotes) && answers.stages
    ? { ...old.quotes, stages: { ...(old.quotes.stages as Record<string, unknown>), only: answers.stages.only } }
    : old.quotes;
  return {
    status: d.status,
    reason: d.reason,
    evidence: { ...old, quotes, site_problem: siteProblem, early_deal_count: earlyDealCount, checks: d.checks },
  };
}
