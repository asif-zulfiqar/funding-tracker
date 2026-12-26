// Qualifies one investor on its own website. Steps, in order:
// 1. robots.txt first (same rules as npm run verify); every page is checked against it.
// 2. The home page; the terms page if the home page links one: a ban on automated access
//    stops here and nothing from the site is used.
// 3. At most 3 content pages: home, one thesis / about / FAQ page, one apply / pitch page
//    (only those the home page links). At most 12,000 characters of their text in all.
// 4. Qwen with search off answers in JSON with a quote and page URL for each answer; code
//    checks every quote and drops what fails.
// 5. decideFit (code) gives fit, likely, not_fit or review.
// The fetcher and the model are passed in, so tests use a fake site and a fake model.

import type { InvestorStage } from "../../constants.ts";
import type { DirectoryClaims } from "../directory/claims.ts";
import type { Fetcher } from "../verify/fetcher.ts";
import { extractLinks, htmlToText, type PageLink } from "../verify/html.ts";
import { findPages, termsForbidAutomation } from "../verify/pages.ts";
import { createRobotsGate, isHtml, isOk, MIN_READABLE_TEXT, problemReason, type RobotsRead } from "../verify/site-rules.ts";
import { parseObjectJson } from "../verify/verify-firm.ts";
import { hostOf, siteRoot, websiteRejection } from "../verify/website.ts";
import { buildQualifyPrompt, checkFitAnswers, fitText, type CheckedFit, type QualifyPage } from "./answers.ts";
import { decideFit, type FitDecision } from "./decide.ts";
import { APPLY_LINK, findQualifyPages } from "./pages.ts";

export const MAX_QUALIFY_PAGES = 3;
const JSON_RETRIES = 2;

export interface FirmToQualify {
  id: string;
  name: string;
  website: string;
  early_deal_count: number;
  /** What investor lists say; the website comes first. */
  directory?: DirectoryClaims | null;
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

export interface FitEvidence {
  website: string | null;
  pages: { kind: "home" | "terms" | "info" | "apply"; url: string; status: number | null; used: boolean }[];
  robots: RobotsRead[];
  terms: { url: string; forbids: string | null } | null;
  /** Why nothing from the website was used, or null. */
  site_problem: string | null;
  quotes: Record<string, SavedQuote>;
  dropped: { field: string; reason: string }[];
  early_deal_count: number;
  /** Each point with where it came from: website, deal or directory. */
  checks: FitDecision["checks"] | null;
  notes: string[];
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
    return finish(decideFit({ answers: null, earlyDealCount: firm.early_deal_count, siteProblem: problem, directory: firm.directory }), null, temporary);
  };

  const root = siteRoot(firm.website);
  const rejection = websiteRejection(root, firm.name);
  if (!root || rejection) return siteProblem(`saved website ${firm.website} not used: ${rejection ?? "not a web address"}`);
  evidence.website = root;

  const gate = createRobotsGate(fetcher, (read) => evidence.robots.push(read));
  const homeBlock = await gate.block(root);
  if (homeBlock) return siteProblem(homeBlock);
  const home = await fetcher.get(root);
  evidence.pages.push({ kind: "home", url: home.url, status: home.status, used: false });
  if (!isOk(home)) return siteProblem(problemReason(home));
  if (!isHtml(home)) return siteProblem("site did not open (not an HTML page)");
  const finalRejection = websiteRejection(home.url, firm.name);
  if (finalRejection) return siteProblem(`website redirects to ${hostOf(home.url)}: ${finalRejection}`);
  if (new URL(home.url).origin !== new URL(root).origin) {
    const redirectBlock = await gate.block(home.url);
    if (redirectBlock) return siteProblem(redirectBlock);
  }

  const homeLinks = extractLinks(home.body, home.url);
  const terms = findPages(homeLinks, home.url).terms;
  if (terms) {
    const termsBlock = await gate.block(terms);
    if (termsBlock) return siteProblem(`terms page could not be checked (${termsBlock})`);
    const res = await fetcher.get(terms);
    evidence.pages.push({ kind: "terms", url: res.url, status: res.status, used: false });
    if (!isOk(res) || !isHtml(res)) return siteProblem(`terms page could not be read (${isOk(res) ? "not an HTML page" : problemReason(res)})`);
    const forbids = termsForbidAutomation(htmlToText(res.body));
    evidence.terms = { url: res.url, forbids };
    if (forbids) return siteProblem("terms forbid automated access");
  }
  evidence.pages[0].used = true;

  const applyLinks = (links: readonly PageLink[]) => links.filter((l) => APPLY_LINK.test(l.url) || APPLY_LINK.test(l.text));
  const pages: QualifyPage[] = [{ url: home.url, text: htmlToText(home.body), links: applyLinks(homeLinks) }];
  const linked = findQualifyPages(homeLinks, home.url);
  for (const kind of ["info", "apply"] as const) {
    const url = linked[kind];
    if (!url || pages.length >= MAX_QUALIFY_PAGES) continue;
    const block = await gate.block(url);
    if (block) {
      evidence.notes.push(`${kind} page skipped: ${block}`);
      continue;
    }
    const res = await fetcher.get(url);
    const usable = isOk(res) && isHtml(res);
    evidence.pages.push({ kind, url: res.url, status: res.status, used: usable });
    if (res.problem === "blocked") {
      evidence.notes.push(`${kind} page: ${problemReason(res)}; no more pages fetched`);
      break; // never work around a block
    }
    if (!usable) {
      evidence.notes.push(`${kind} page skipped: ${isOk(res) ? "not an HTML page" : problemReason(res)}`);
      continue;
    }
    pages.push({ url: res.url, text: htmlToText(res.body), links: applyLinks(extractLinks(res.body, res.url)) });
  }

  const shown = fitText(pages);
  if (shown.reduce((n, p) => n + p.text.length, 0) < MIN_READABLE_TEXT) return siteProblem("site has no readable text (it may need JavaScript)");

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
  return finish(decideFit({ answers: checked, earlyDealCount: firm.early_deal_count, siteProblem: null, directory: firm.directory }), fieldsFrom(checked));
}
