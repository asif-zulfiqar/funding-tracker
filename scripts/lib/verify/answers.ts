// Reading the model's answer about a firm's pages, checking every quote in code, and the
// four confirm rules. Pure functions, so they can be tested.

import { COUNTRIES, INVESTOR_STAGES, type InvestorStage } from "../../../shared/constants.ts";
import { isPlainObject } from "../collect/json.ts";
import { normalizeName } from "../collect/names.ts";
import { checkQuote, normalizeForQuote, type FetchedPage } from "./quotes.ts";

// --- Country words -----------------------------------------------------------

/** Words that show a country in a quote or address: the name, short forms and main cities. */
export const COUNTRY_TERMS: Record<string, readonly string[]> = {
  PK: ["pakistan", "karachi", "lahore", "islamabad", "rawalpindi", "faisalabad", "peshawar"],
  AE: ["united arab emirates", "uae", "u.a.e", "emirates", "dubai", "abu dhabi", "sharjah", "difc", "adgm"],
  QA: ["qatar", "doha"],
  SA: ["saudi arabia", "saudi", "ksa", "riyadh", "jeddah", "dammam", "khobar"],
  US: ["united states", "usa", "u.s.", "u.s.a", "new york", "san francisco", "silicon valley", "palo alto", "menlo park", "boston", "los angeles", "seattle", "austin", "chicago", "miami"],
  GB: ["united kingdom", "uk", "u.k.", "britain", "england", "scotland", "wales", "london", "edinburgh", "manchester", "oxford"],
  CA: ["canada", "toronto", "vancouver", "montreal", "montréal", "ottawa", "calgary"],
  AU: ["australia", "sydney", "melbourne", "brisbane", "adelaide", "canberra"],
};

// Regions that name several of our countries; used only for "invests in".
const REGION_TERMS: { term: string; codes: readonly string[] }[] = [
  { term: "gcc", codes: ["AE", "SA", "QA"] },
  { term: "gulf cooperation council", codes: ["AE", "SA", "QA"] },
];

const displayNames = new Intl.DisplayNames(["en"], { type: "region" });

function termsFor(code: string): readonly string[] {
  if (COUNTRY_TERMS[code]) return COUNTRY_TERMS[code];
  try {
    const name = displayNames.of(code);
    return name && name !== code ? [name.toLowerCase()] : [];
  } catch {
    return [];
  }
}

function hasWord(normalizedText: string, term: string): boolean {
  const t = term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${t}(?![\\p{L}\\p{N}])`, "u").test(normalizedText);
}

export function quoteMentionsCountry(quote: string, code: string): boolean {
  const q = normalizeForQuote(quote);
  return termsFor(code).some((term) => hasWord(q, term));
}

/** A 2-letter code, or one of our countries' names. */
export function toCountryCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (/^[A-Za-z]{2}$/.test(v)) return v.toUpperCase();
  const lower = v.toLowerCase();
  const byName = COUNTRIES.find((c) => c.name.toLowerCase() === lower || COUNTRY_TERMS[c.code]?.[0] === lower);
  return byName?.code ?? null;
}

// --- The model's answer ------------------------------------------------------

export const ANSWER_FIELDS = [
  "is_this_firm", "invests_in_startups", "base_country", "invests_in", "stages", "focus", "latest_investment",
] as const;
export type AnswerField = (typeof ANSWER_FIELDS)[number];

export interface VerifiedQuote {
  quote: string;
  page_url: string;
}

export interface CheckedAnswers {
  isThisFirm: (VerifiedQuote & { value: boolean }) | null;
  investsInStartups: (VerifiedQuote & { value: boolean }) | null;
  baseCountry: (VerifiedQuote & { value: string }) | null;
  investsIn: (VerifiedQuote & { value: string[] }) | null;
  stages: (VerifiedQuote & { value: InvestorStage[] }) | null;
  focus: (VerifiedQuote & { value: string[] }) | null;
  latestInvestment: (VerifiedQuote & { value: string }) | null;
  /** Answers that were given but failed a check, with the reason. */
  dropped: { field: AnswerField; reason: string }[];
}

const INVEST_WORDS = /invest|fund|capital|portfolio|venture|backs?\b|backing|seed|startup|start-up|founder|entrepreneur|cheque|check size|ticket/i;

export const STAGE_PATTERNS: Record<InvestorStage, RegExp> = {
  pre_seed: /pre[- ]?seed/,
  seed: /\bseed\b/, // tested after "pre-seed" is taken out of the quote
  series_a: /series a\b/,
  series_b: /series b\b/,
  growth: /growth|late[- ]stage|series [c-f]\b/,
};

const STOP_WORDS = new Set(["the", "and", "for", "with", "from", "into", "our", "led", "its", "inc", "ltd", "round"]);

function words(text: string): string[] {
  return normalizeForQuote(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * Checks each field of the model's answer. A field is kept only if its quote exists on the
 * page it names and the value is supported by that quote.
 */
export function checkAnswers(answer: unknown, pages: readonly FetchedPage[]): CheckedAnswers {
  const out: CheckedAnswers = {
    isThisFirm: null, investsInStartups: null, baseCountry: null, investsIn: null, stages: null,
    focus: null, latestInvestment: null, dropped: [],
  };
  if (!isPlainObject(answer)) return out;

  const take = (field: AnswerField): { value: unknown; quote: string; page_url: string } | null => {
    const item = answer[field];
    if (!isPlainObject(item) || item.value === null || item.value === undefined) return null;
    if (Array.isArray(item.value) && item.value.length === 0) return null;
    const check = checkQuote(item.quote, item.page_url, pages);
    if (!check.ok) {
      out.dropped.push({ field, reason: check.reason });
      return null;
    }
    return { value: item.value, quote: String(item.quote).trim(), page_url: check.pageUrl };
  };
  const drop = (field: AnswerField, reason: string) => {
    out.dropped.push({ field, reason });
    return null;
  };

  const firm = take("is_this_firm");
  if (firm) out.isThisFirm = typeof firm.value === "boolean" ? { ...firm, value: firm.value } : drop("is_this_firm", "value is not true or false");

  const invests = take("invests_in_startups");
  if (invests) {
    if (typeof invests.value !== "boolean") drop("invests_in_startups", "value is not true or false");
    else if (invests.value && !INVEST_WORDS.test(invests.quote)) drop("invests_in_startups", "quote does not mention investing");
    else out.investsInStartups = { ...invests, value: invests.value };
  }

  const base = take("base_country");
  if (base) {
    const code = toCountryCode(base.value);
    if (!code) drop("base_country", `"${String(base.value)}" is not a country code`);
    else if (!quoteMentionsCountry(base.quote, code)) drop("base_country", `quote does not name ${code} or one of its cities`);
    else out.baseCountry = { ...base, value: code };
  }

  const investsIn = take("invests_in");
  if (investsIn) {
    const q = normalizeForQuote(investsIn.quote);
    const codes = (Array.isArray(investsIn.value) ? investsIn.value : [investsIn.value]).map(toCountryCode);
    const kept = [...new Set(codes.filter((c): c is string => c !== null))].filter(
      (c) => quoteMentionsCountry(investsIn.quote, c) || REGION_TERMS.some((r) => r.codes.includes(c) && hasWord(q, r.term)),
    );
    if (kept.length > 0) out.investsIn = { ...investsIn, value: kept };
    else drop("invests_in", "quote names none of the countries given");
  }

  const stages = take("stages");
  if (stages) {
    const q = normalizeForQuote(stages.quote);
    const given = (Array.isArray(stages.value) ? stages.value : []).filter(
      (s): s is InvestorStage => typeof s === "string" && (INVESTOR_STAGES as readonly string[]).includes(s),
    );
    const withoutPreSeed = q.replace(/pre[- ]?seed/g, " ");
    const kept = [...new Set(given)].filter((s) => STAGE_PATTERNS[s].test(s === "seed" ? withoutPreSeed : q));
    if (kept.length > 0) out.stages = { ...stages, value: kept };
    else drop("stages", "quote names none of the stages given");
  }

  const focus = take("focus");
  if (focus) {
    const quoteWords = new Set(words(focus.quote));
    const kept = [...new Set(
      (Array.isArray(focus.value) ? focus.value : [])
        .filter((f): f is string => typeof f === "string")
        .map((f) => f.trim().toLowerCase())
        .filter((f) => f.length > 0 && f.length <= 40 && words(f).some((w) => quoteWords.has(w))),
    )].slice(0, 8);
    if (kept.length > 0) out.focus = { ...focus, value: kept };
    else drop("focus", "quote supports none of the focus areas given");
  }

  const latest = take("latest_investment");
  if (latest) {
    const value = typeof latest.value === "string" ? latest.value.trim() : "";
    const quoteWords = new Set(words(latest.quote));
    const supported = words(value).some((w) => w.length >= 3 && !STOP_WORDS.has(w) && quoteWords.has(w));
    if (value && value.length <= 150 && supported) out.latestInvestment = { ...latest, value };
    else drop("latest_investment", "quote does not support the value");
  }
  return out;
}

// --- Name match ----------------------------------------------------------------

function looseText(text: string): string {
  return ` ${text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

/** True when the firm's name (or its name without a part in brackets) appears on a fetched page. */
export function nameOnPages(name: string, pages: readonly FetchedPage[]): boolean {
  const variants = new Set(
    [name, name.replace(/\([^)]*\)/g, " ")].map((v) => normalizeName(v)).filter((v) => v.length >= 2),
  );
  return pages.some((p) => {
    const text = looseText(p.text);
    return [...variants].some((v) => text.includes(` ${v} `));
  });
}

// --- The four confirm rules ----------------------------------------------------

export interface DecideInput {
  /** Why the site could not be used (did not open, robots.txt, terms, block), or null. */
  siteProblem: string | null;
  nameOnSite: boolean;
  answers: CheckedAnswers;
  /** The country the firm is listed under. */
  recordCountry: string | null;
}

export interface Decision {
  status: "confirmed" | "needs_review";
  reason: string;
  checks: { site_opens: boolean; name_matches: boolean; invests_in_startups: boolean; country_shown: boolean };
}

/**
 * Confirmed only if all four pass: the site opens, the name matches, a quote shows it invests
 * in startups, and a quote or address shows the country. Otherwise needs_review with the reasons.
 */
export function decide(input: DecideInput): Decision {
  const { answers } = input;
  const siteOpens = input.siteProblem === null;
  const reasons: string[] = [];
  if (!siteOpens) {
    return {
      status: "needs_review",
      reason: input.siteProblem as string,
      checks: { site_opens: false, name_matches: false, invests_in_startups: false, country_shown: false },
    };
  }

  const nameMatches = input.nameOnSite && answers.isThisFirm?.value !== false;
  if (!input.nameOnSite) reasons.push("name not found on the site");
  else if (answers.isThisFirm?.value === false) reasons.push("the site is about a different organization");

  const investsInStartups = answers.investsInStartups?.value === true;
  if (!investsInStartups) reasons.push("no quote shows it invests in startups");

  let countryShown = answers.baseCountry !== null;
  if (!countryShown) reasons.push("country not stated");
  else if (input.recordCountry && answers.baseCountry && input.recordCountry !== answers.baseCountry.value &&
    !(answers.investsIn?.value ?? []).includes(input.recordCountry)) {
    countryShown = false;
    reasons.push(`country mismatch: the site says based in ${answers.baseCountry.value}, listed under ${input.recordCountry}`);
  }

  const all = siteOpens && nameMatches && investsInStartups && countryShown;
  return {
    status: all ? "confirmed" : "needs_review",
    reason: all ? "all four checks passed" : reasons.join("; "),
    checks: { site_opens: siteOpens, name_matches: nameMatches, invests_in_startups: investsInStartups, country_shown: countryShown },
  };
}
