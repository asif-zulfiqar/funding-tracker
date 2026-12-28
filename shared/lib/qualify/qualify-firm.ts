// Qualifies one investor on its own website. Steps, in order:
// 1. readInvestorSite: robots.txt, the terms page, then at most 3 content pages.
// 2. Qwen with search off reads at most 12,000 characters of their text and answers in JSON
//    with a quote and page URL for each answer; code checks every quote and drops what fails.
// 3. decideFit (code) gives fit, likely, not_fit or review.
// The fetcher and the model are passed in, so tests use a fake site and a fake model.

import type { InvestorStage } from "../../constants.ts";
import type { DirectoryClaims } from "../directory/claims.ts";
import type { Fetcher } from "../verify/fetcher.ts";
import { parseObjectJson } from "../verify/verify-firm.ts";
import { buildQualifyPrompt, checkFitAnswers, fitText, type CheckedFit } from "./answers.ts";
import { decideFit, type FitAnswers, type FitDecision } from "./decide.ts";
import { readInvestorSite, type SiteRecord } from "./read-site.ts";

const JSON_RETRIES = 2;

export interface FirmToQualify {
  id: string;
  name: string;
  website: string;
  early_deal_count: number;
  /** What investor lists say; the website comes first. */
  directory?: DirectoryClaims | null;
  /** What npm run scan:fit found in its website text (readScan). */
  scan?: FitAnswers | null;
}

export interface QualifyDeps {
  fetcher: Fetcher;
  /** One model call with search off; returns the answer text. */
  ask: (prompt: string) => Promise<string>;
  now?: () => Date;
}

export interface FitFields {
  stages: InvestorStage[] | null;
  ai_focus: "yes" | "not_stated";
  b2b: "yes" | "consumer_only" | "not_stated";
  geo_scope: "global" | "multi_region" | "limited" | "not_stated";
  geo_note: string | null;
  apply_url: string | null;
  check_size: string | null;
  leads_rounds: string | null;
  verticals: string[] | null;
}

interface SavedQuote {
  value: unknown;
  quote: string;
  page_url: string;
  /** stages only: the quote says these are the only stages. */
  only?: boolean;
}

export interface FitEvidence extends SiteRecord {
  quotes: Record<string, SavedQuote>;
  dropped: { field: string; reason: string }[];
  early_deal_count: number;
  /** Each point with where it came from (PointSource). */
  checks: FitDecision["checks"] | null;
}

export interface QualifyResult {
  status: FitDecision["status"];
  reason: string;
  checkedAt: string;
  /** Only when the site was read and the model answered. */
  fields: FitFields | null;
  /** The site did not open or the answer was unusable this time: --recheck keeps an earlier good reading. */
  temporary: boolean;
  evidence: FitEvidence;
}

function fieldsFrom(a: CheckedFit): FitFields {
  return {
    stages: a.stages?.value ?? null,
    ai_focus: a.aiFocus ? "yes" : "not_stated",
    b2b: a.b2b?.value ?? "not_stated",
    geo_scope: a.geoScope?.value ?? "not_stated",
    geo_note: a.geoNote?.value ?? null,
    apply_url: a.applyUrl?.value ?? null,
    check_size: a.checkSize?.value ?? null,
    leads_rounds: a.leadsRounds?.value ?? null,
    verticals: a.verticals?.value ?? null,
  };
}

export async function qualifyFirm(firm: FirmToQualify, deps: QualifyDeps): Promise<QualifyResult> {
  const now = deps.now ?? (() => new Date());
  const { fetcher } = deps;
  const evidence: FitEvidence = {
    website: null, pages: [], robots: [], terms: null, site_problem: null, quotes: {}, dropped: [], early_deal_count: firm.early_deal_count, checks: null, notes: [],
  };
  const finish = (decision: FitDecision, fields: FitFields | null = null, temporary = false): QualifyResult => {
    evidence.checks = decision.checks;
    return { status: decision.status, reason: decision.reason, checkedAt: now().toISOString(), fields, temporary, evidence };
  };
  const siteProblem = (problem: string, temporary = problem.includes("site did not open")) => {
    evidence.site_problem = problem;
    return finish(decideFit({ answers: null, earlyDealCount: firm.early_deal_count, siteProblem: problem, scan: firm.scan, directory: firm.directory }), null, temporary);
  };

  const site = await readInvestorSite(firm, fetcher);
  Object.assign(evidence, site.record);
  if (site.record.site_problem) return siteProblem(site.record.site_problem);
  const shown = fitText(site.pages);

  const prompt = buildQualifyPrompt(firm.name, shown);
  let answer: Record<string, unknown> | null = null;
  for (let attempt = 0; attempt <= JSON_RETRIES && !answer; attempt++) answer = parseObjectJson(await deps.ask(prompt));
  if (!answer) return siteProblem("the AI answer was not valid JSON", true);

  // Quotes are checked against the text the model was shown.
  const checked = checkFitAnswers(answer, shown);
  evidence.dropped = checked.dropped;
  const quotes: [string, SavedQuote | null][] = [
    ["stages", checked.stages], ["ai_focus", checked.aiFocus], ["b2b", checked.b2b],
    ["geo_scope", checked.geoScope], ["geo_note", checked.geoNote], ["apply_url", checked.applyUrl],
    ["check_size", checked.checkSize], ["leads_rounds", checked.leadsRounds], ["verticals", checked.verticals],
  ];
  for (const [field, q] of quotes) if (q) evidence.quotes[field] = { value: q.value, quote: q.quote, page_url: q.page_url };
  if (checked.stages) evidence.quotes.stages.only = checked.stages.only;
  return finish(decideFit({ answers: checked, earlyDealCount: firm.early_deal_count, siteProblem: null, scan: firm.scan, directory: firm.directory }), fieldsFrom(checked));
}
