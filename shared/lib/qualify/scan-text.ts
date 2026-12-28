// npm run scan:fit: finds early stage, AI, B2B and geography in the text of an investor's own
// pages with phrase rules, sentence by sentence. No AI. Each point keeps the exact sentence
// and its page URL. The rules are strict on purpose: a sentence that is a question, a
// negation, news, a biography or about somebody else gives nothing, and two sentences that
// contradict each other give nothing. A point that is missed is only "not stated".

import type { InvestorStage } from "../../constants.ts";
import { stagesIn } from "../directory/claims.ts";
import { readGeography } from "../directory/geography.ts";
import { htmlToText } from "../verify/html.ts";
import type { FitAnswers } from "./decide.ts";

const MIN_SENTENCE = 12;
const MAX_SENTENCE = 400;

const ABBREVIATION = /(?:\b(?:U\.S(?:\.A)?|U\.K|E\.U|A\.I|e\.g|i\.e|etc|Inc|Ltd|Co|Corp|St|vs|approx|Mr|Mrs|Ms|Dr|No))\.$/i;

/** The visible text as sentences: one block (paragraph, heading, list item) never runs into the next. */
export function sentencesOf(html: string): string[] {
  // Line breaks in the HTML source are only spaces; htmlToText puts each block on its own line.
  const lines = htmlToText(html.replace(/[\r\n]+/g, " ")).split("\n");
  return lines.flatMap((line) => {
    const out: string[] = [];
    let open = false;
    for (const piece of line.split(/(?<=[.!?]["”’)]?)\s+(?=["“‘(]?[\p{Lu}\d])/u)) {
      if (open) out[out.length - 1] += ` ${piece}`;
      else out.push(piece);
      open = ABBREVIATION.test(piece);
    }
    return out.map((s) => s.trim());
  });
}

// --- Is the sentence about how this investor invests? ------------------------------

// "back" as a verb, not "give back", "back office" or "back in 2010".
const BACK = String.raw`(?<!\b(?:give|gives|giving|come|comes|go|look|looking|get|bring|welcome|way|pay|paid|hold|held|feed|dating) )\bback(?:s|ing)?\b(?![ -](?:to|office|end|in|up|when|then|and|at|home)\b)`;
const FOUNDERS = String.raw`(?:\w+[ -]){0,4}(?:founders?|entrepreneurs?|startups?|start-ups|companies|teams|builders)`;
const INVEST = String.raw`(?:\binvest(?:s|ing|ments?)?\b|${BACK}|\b(?:we|to|and|who|that|also|only|which) fund\b|\bfunds (?!are|is|that|which|use|have)|\bfunding (?=${FOUNDERS})|\bpartner(?:s|ing)? with (?=${FOUNDERS}))`;
const INVESTING = new RegExp(`${INVEST}|\\binvestors?\\b|\\b(?:co-)?leads?(?:ing)?\\b(?! generation| time| to)|\\bfunds?\\b|\\bche(?:que|ck)s?\\b|\\bpartner(?:s|ing)? with\\b`, "i");
const STAGE_TALK = /\bstages?\b/i;
const FOCUS_TALK = /\b(focus(es|ed|ing)?|target(s|ing)?|speciali[sz](e|es|ed|ing)|firm|vc|venture)\b/i;

/** Any of these and the sentence is left out: when unsure, nothing is saved. */
const LEFT_OUT: readonly RegExp[] = [
  /\?["”’)]?$/, // a question says nothing
  /^["“]/, // somebody is quoted
  /@|\d{3}[-. ]\d{4}\b/, // never keep an email or phone number
  /\b(not|never|don't|doesn't|won't|can't|cannot|isn't|aren't|no|nor|neither|without|unlike|instead of|rather than|except|excluding|other than|rarely|avoid|too early|used to|historically|no longer|in the past)\b/i,
  /\b(raised|raises|secured|secures|closed|closes|announc\w+|acquired|exited)\b/i, // news
  /\bhelp\w*\b.{0,80}\b(raise|raising|get funded|funding|fundraising|investors)\b/i, // a service, not an investment
  /\b(he|she|his|her|hers|previously|formerly|prior to|before joining|joined|career|worked|served|serves|years of experience)\b/i, // biographies
  /\b(our|my) (first |last |next |own )?(pre-?seed|seed|series [a-z]) (round|raise|funding|investment|financing)\b/i, // a founder speaking
  /\b(invested in|backed|believed in|partnered with|led by|supported) (us|me)\b/i,
  /\b(blog|guide|podcast|newsletter|webinar|articles?|read more|learn (more|how)|how to|event|report|course|hiring|vacanc(y|ies)|careers?|join our team|cookies?|portfolio)\b/i,
  /\b(most|many|other|some|traditional|typical) (\w+ )?(vcs?|investors|funds|firms)\b/i, // about others
  /\bfunds?[- ]of[- ]funds?\b|\b(venture capital|vc|fund|emerging) managers\b/i, // invests in funds, not in startups
  /\b(may|might|could|would|hope to|plan to|aim to become)\b/i,
];

const LEGAL_WORDS = /\b(ventures?|capital|partners|fund|funds|vc|group|management|holdings?|investments?|advisors?|advisers?|family office|llc|llp|ltd|inc|lp|the)\b/gi;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The start of a sentence that names the investor: its whole name, or its name without "Ventures" and the like. */
function nameStart(name: string): RegExp | null {
  const full = plain(name);
  const short = full.replace(LEGAL_WORDS, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const names = [full, ...(short.length >= 4 ? [short] : [])].filter(Boolean).map((n) => escape(n).replace(/\s+/g, "\\s+"));
  return names.length > 0 ? new RegExp(`^(?:at |welcome to )?(?:${names.join("|")})(?![\\p{L}\\p{N}])`, "iu") : null;
}

/** Plain quotes, dashes and spaces; capitals are kept ("US", "AI"). */
const plain = (s: string) =>
  s.normalize("NFKC").replace(/[‘’‚‛′`]/g, "'").replace(/[“”„‟″]/g, '"').replace(/[‐‑‒–—―−]/g, "-").replace(/\s+/g, " ").trim();

const SUBJECT = /\b(we|we're|we've|our)\b|\b(the|this) (fund|firm|team)\b|^(invest|back|fund|lead|partner)ing\b|^(an? |the )?([\w/&,-]+ ){0,8}(funds?|investors?|vc|venture capital)\b/i;

function aboutInvesting(s: string, byName: RegExp | null): boolean {
  if (LEFT_OUT.some((re) => re.test(s))) return false;
  return SUBJECT.test(s) || (byName?.test(s) ?? false);
}

// --- Stage ------------------------------------------------------------------------

const SEED_OTHER = /\bseeds\b|\bseedlings?\b|\bseed (oils?|banks?|crops?|production|variet\w+|genetics|treatment|technolog\w+|breeding|data|list|ideas?)\b|\b(plant|sow)\w* (the |a |our )?seed\b|\b(the|a) seed of\b/gi;
const FARMING = /\b(crops?|farm\w*|grains?|soil|harvest\w*|plants?|horticultur\w*)\b/i;
// "seed" on its own is only a stage next to one of these.
const SEED_STAGE = /\bseed[- ]?(stages?|rounds?|funds?|funding|capital|invest\w*|cheques?|checks?|financing|deals?|vc|venture)\b|\bpre-?seed\b.{0,15}\bseed\b|\bseed\b.{0,20}\bseries [a-c]\b|\bseries [a-c]\b.{0,15}\bseed\b|\b(at|from) (the )?seed\b/i;
const SEED_FIRMS = /\bseed (startups?|companies|founders)\b/i;
const AFTER_SEED = /\b(after|beyond|past|following|since|completed|graduat\w*)\b.{0,30}\bseed\b/i;
const GROWTH = /\bgrowth[- ](stage|equity|capital|rounds?)\b|\blate(r)?[- ]stage\b|\bseries [c-f]\b/i;
const ONLY = /\b(only|exclusively|solely)\b/i;
const A_AND_LATER = /\bseries [a-e]( rounds?| stage)?( and| or|,)? (later|beyond|above|onwards?|up|upwards?)\b|\bseries [a-e]\+/i;
const FOLLOWING = /\b(follow\w*|support|continue|through)\b/i;

interface StageHit { value: InvestorStage[]; only: boolean; strict: boolean }

function stageHit(s: string): StageHit | null {
  if (!INVESTING.test(s) && !(STAGE_TALK.test(s) && FOCUS_TALK.test(s))) return null;
  if (AFTER_SEED.test(s)) return null;
  const t = s.replace(/\bpost[- ]?seed\b/gi, " ").replace(SEED_OTHER, " ");
  const seedMeant = SEED_STAGE.test(t) || (SEED_FIRMS.test(t) && !FARMING.test(t));
  const value = stagesIn(t).filter((v) => (v === "seed" ? seedMeant : v === "growth" ? GROWTH.test(t) : true));
  if (value.length === 0) return null;
  // A stage named only as "post-seed" or in another meaning, next to later stages: unsure.
  const early = value.some((v) => v === "pre_seed" || v === "seed");
  if (early) return { value, only: false, strict: false };
  if (/\bseed\b/i.test(s)) return null;
  const strict = ONLY.test(s);
  return { value, only: strict || (A_AND_LATER.test(s) && !FOLLOWING.test(s)), strict };
}

// --- AI and B2B: the thing it invests in, not a tool it uses --------------------------

// The topic is replaced by a mark, so "AI" needs its capitals and everything else does not.
const TOPIC = "\uE001";
const AI = /(?<![\p{L}\p{N}.])(?:AI|A\.I\.|[Aa]rtificial [Ii]ntelligence|ARTIFICIAL INTELLIGENCE|[Mm]achine [Ll]earning|MACHINE LEARNING)(?![\p{L}\p{N}])/gu;
const B2B = /\b(?:b2b|saas|enterprise software)\b/gi;
const VEHICLE = String.raw`\b(?:funds?|investors?|vc|venture capital|venture firm|firm)\b`;
/** Its own tools: "our AI platform", "we use AI to find deals", "to improve our operations". */
const OWN_TOOL = /\b(our|its) (own |proprietary |in-house )?([\w-]+ ){0,2}(platform|tools?|technolog\w+|systems?|models?|process\w*|operations|research|clients?|software|data|infrastructure|engine|algorithms?|workflows?)\b|\b(we|fund|firm|team|funds) (also )?(use|uses|using|apply|applies|leverag\w+|harness\w*|build|builds|built|develop\w*|offer|offers|provide|provides)\b|\b(powered|driven|enabled|assisted) by\b|\bwith (the help of )?\uE001|(\uE001|\bdata)[- ](driven|powered|enabled|assisted) (invest|fund|vc|venture|approach|strateg|process|sourcing|platform)/i;
const NOUN = /\b(founders?|entrepreneurs?|startups?|start-ups|companies|teams|builders|businesses)\b/i;
const FOCUS = String.raw`\b(?:focus(?:es|ed|ing)?(?: areas?| sectors?)?(?: is| are| include)?(?: on|:)?|speciali[sz](?:es?|ed|ing) in|sectors?|themes?|thesis)`;

const LINKED = new RegExp(`(?:${INVEST}|\\blead(?:s|ing)?\\b.{0,40}\\brounds?\\b|${VEHICLE}|${FOCUS})(.*?)${TOPIC}`, "iu");
const TOPIC_FUND = new RegExp(`${TOPIC}(?:[- ][\\w/&,-]+){0,5}?[- ]${VEHICLE}`, "iu");
const TOPIC_WE_BACK = new RegExp(`${TOPIC}.{0,40}\\b(?:startups|companies|founders) (?:that )?we (?:back|fund|invest)\\b`, "iu");

function investsIn(sentence: string, topic: RegExp): boolean {
  const s = sentence.replace(topic, TOPIC);
  if (!s.includes(TOPIC) || OWN_TOOL.test(s) || !(INVESTING.test(s) || FOCUS_TALK.test(s))) return false;
  // "we invest in ... AI", "a fund for AI founders", "we focus on AI startups"
  const after = LINKED.exec(s);
  if (after) {
    const between = after[1];
    // "we invest using AI": the tool, unless a company is named before it ("companies using AI").
    if (/\b(us(e|es|ing)|through|via|by|leverag\w+|with|harness\w*)\b/i.test(between) && !NOUN.test(between)) return false;
    return true;
  }
  // "AI-first seed fund", "B2B SaaS investor", "AI startups we back"
  return TOPIC_FUND.test(s) || TOPIC_WE_BACK.test(s);
}

const CONSUMER = String.raw`(?:consumers?|b2c|d2c|dtc|direct[- ]to[- ]consumer)`;
const CONSUMER_ONLY = new RegExp(`\\b(?:only|exclusively|solely)\\b[^,;:]{0,40}\\b${CONSUMER}\\b|\\b${CONSUMER}[- ]only\\b`, "i");
const BUSINESS = /\bb2b|\benterprises?\b|\bsaas\b|\bbusiness(es)?\b/i;

// --- Geography: where it invests, never where its office is -----------------------------

const GEO_INVEST = new RegExp(`\\binvest(?:s|ing|ments?)?\\b(?! (?:from|out of)\\b)|${BACK}|\\b(?:we|to|and|also|only) fund\\b|\\bpartner(?:s|ing)? with (?=${FOUNDERS})`, "i");
const OFFICE = /\b(offices?|headquarter\w*|hq|presence|hubs?|address|located in|team (members )?(in|across)|we are based|we're based)\b/i;
/** The company sells, grows or competes there: not where the investor invests. */
const THEIR_MARKET = /\b(who|which|whose|can|scal\w*|sell\w*|compet\w*|expan\w*|grow\w*|solv\w*|serv\w*|enter\w*|launch\w*|customers?|clients?|consumers?|markets? leaders?|impact|ambitio\w*|leaders?|leading|operat\w*|problems?|users?|brands?|transform\w*|chang\w*|reach\w*|going|go|become|becoming|build\w*|creat\w*|investors|including|such as|like|e\.g\.)\b/i;
const EVERYWHERE = /\b(globally|worldwide|world-wide|anywhere(?! (in|except|within|across)\b)|anywhere in the world|around the world|across the (globe|world)|all over the world|regardless of (geography|location)|in any (country|geography|location))\b(?![- ](competitive|scalable|relevant|recogni[sz]ed|ambitious|minded|known|leading|significant))/i;
const AGNOSTIC = /\b(geography|geo|geographically|location)[- ]agnostic\b|\bsector[- ]and[- ](geography|geo|location)[- ]agnostic\b/i;
const CUT = /[;:()|]|\bwith\b|\bwhile\b|\bwhere\b|\bwhen\b|\bfrom our\b|,? (and |but )?(we|our)\b/i;

type Geo = "global" | "multi_region" | "limited";
const cut = (t: string) => t.split(CUT)[0].trim();

function geographyHit(s: string): Geo | null {
  if (OFFICE.test(s)) return null;
  if (AGNOSTIC.test(s)) return "global";
  const m = GEO_INVEST.exec(s);
  if (!m) return null;
  const rest = s.slice(m.index + m[0].length);
  // "only in Texas", "exclusively US-based", also when "only" stands before the verb.
  const only = /\b(only|exclusively|solely)\b/i.exec(s);
  if (only) {
    if (/\b(the|an?|its|one of the|is|are) only\b/i.test(s)) return null; // "the only fund in Texas"
    const last = /([\p{L}.]+ [\p{L}.]+) (?:only|exclusively)[.!]?$/iu.exec(s);
    const fragment = cut(last ? last[1].replace(/^(the|in|across|within) /i, "") : s.slice(only.index + only[0].length));
    if (THEIR_MARKET.test(fragment)) return null;
    const geo = readGeography(fragment);
    if (geo === "limited" && !last && !/\b(in|within|across|from)\b|-based\b/i.test(fragment)) return null;
    return geo === "limited" || geo === "multi_region" ? geo : null;
  }
  const everywhere = EVERYWHERE.exec(rest);
  if (everywhere) return THEIR_MARKET.test(rest.slice(0, everywhere.index)) ? null : "global";
  const fragment = cut(rest);
  if (THEIR_MARKET.test(fragment) || !/\b(in|across|throughout|within|between|both|from|spanning|covering)\b/i.test(fragment)) return null;
  return readGeography(fragment) === "multi_region" ? "multi_region" : null;
}

const OUTSIDE = /\b(?:we|fund|firm) (?:do not|don't|does not|never) (?:currently )?invest outside (?:of )?(.+)$/i;

/** "We do not invest outside Canada": the one negation that is clear. */
function outsideHit(s: string): Geo | null {
  const m = OUTSIDE.exec(s);
  return m && readGeography(cut(m[1])) === "limited" ? "limited" : null;
}

// --- All pages ----------------------------------------------------------------------

const EARLY = new Set<InvestorStage>(["pre_seed", "seed"]);

/** The four points found, each with its sentence and page; geoNote is never set by a scan. */
export function scanPages(investorName: string, pages: readonly { url: string; html: string }[]): FitAnswers {
  const byName = nameStart(investorName);
  const stages: NonNullable<FitAnswers["stages"]>[] = [];
  let strictLater = false;
  const ai: NonNullable<FitAnswers["aiFocus"]>[] = [];
  const b2b: NonNullable<FitAnswers["b2b"]>[] = [];
  const geo: NonNullable<FitAnswers["geoScope"]>[] = [];

  for (const { url, html } of pages) {
    for (const quote of new Set(sentencesOf(html))) {
      if (quote.length < MIN_SENTENCE || quote.length > MAX_SENTENCE) continue;
      const s = plain(quote);
      const found = <T>(value: T) => ({ value, quote, page_url: url });
      if (!aboutInvesting(s, byName)) {
        const outside = /[@?]/.test(s) ? null : outsideHit(s);
        if (outside) geo.push(found(outside));
        continue;
      }
      const stage = stageHit(s);
      if (stage) {
        stages.push({ ...found(stage.value), only: stage.only });
        strictLater ||= stage.strict;
      }
      if (investsIn(s, AI)) ai.push(found("yes" as const));
      if (CONSUMER_ONLY.test(s) && !BUSINESS.test(s) && INVESTING.test(s)) b2b.push(found("consumer_only" as const));
      else if (investsIn(s, B2B)) b2b.push(found("yes" as const));
      const where = geographyHit(s);
      if (where) geo.push(found(where));
    }
  }

  // Early stages first, then the sentence that names most stages.
  const isEarly = (x: { value: InvestorStage[] }) => x.value.some((v) => EARLY.has(v));
  const early = stages.filter(isEarly).sort((a, b) => b.value.length - a.value.length)[0];
  const later = stages.filter((x) => !isEarly(x)).sort((a, b) => Number(b.only) - Number(a.only) || b.value.length - a.value.length)[0];
  const agree = <T extends { value: string }>(hits: T[], against: string): T | null =>
    hits.some((h) => h.value === against) && hits.some((h) => h.value !== against) ? null : (hits[0] ?? null);
  return {
    // "Only Series A" on one page and "seed" on another: unsure, nothing.
    stages: early && strictLater ? null : (early ?? later ?? null),
    aiFocus: ai[0] ?? null,
    b2b: agree(b2b, "consumer_only"),
    geoScope: agree([...geo].sort((a, b) => Number(b.value === "global") - Number(a.value === "global")), "limited"),
    geoNote: null,
  };
}
