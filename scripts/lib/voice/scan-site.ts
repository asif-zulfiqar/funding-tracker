// Reads a VC firm's own website for npm run scan:voice, with the same rules as npm run verify
// (fetcher, robots.txt, terms, links, blocks), but fewer pages:
// 1. robots.txt first; every page is checked against it, and its crawl-delay is respected.
// 2. The home page; then the terms page if the home page links one: a ban on automated
//    access stops here and nothing from the site is used.
// 3. The portfolio page, only when the home page links it.
// One fetcher per site: one request at a time, at least 2 s apart. Different sites may run in
// parallel; a host gate keeps 2 s between requests to the same host even across fetchers.

import type { Fetcher } from "../../../shared/lib/verify/fetcher.ts";
import { extractLinks, htmlToText } from "../../../shared/lib/verify/html.ts";
import { findPages, termsForbidAutomation } from "../../../shared/lib/verify/pages.ts";
import { createRobotsGate, isHtml, isOk, MIN_READABLE_TEXT, problemReason } from "../../../shared/lib/verify/site-rules.ts";
import { hostOf, siteRoot, websiteRejection } from "../../../shared/lib/verify/website.ts";
import { findVoiceMatches, type ScannedPage, type VoiceStartup } from "./match.ts";
import type { ScanNote, WebsiteEvidence } from "../../../shared/lib/voice/evidence.ts";

export type SiteRead =
  | { ok: true; pages: ScannedPage[]; notes: string[] }
  | { ok: false; reason: string; pagesTried: string[] };

const readPage = (url: string, body: string): ScannedPage => ({
  url,
  text: htmlToText(body),
  links: extractLinks(body, url, { keepAllBlocks: true }),
});

/** Home page and portfolio page of the site, or the reason it could not be read. */
export async function readFirmSite(website: string, fetcher: Fetcher, firmName: string | null = null): Promise<SiteRead> {
  const tried: string[] = [];
  const fail = (reason: string): SiteRead => ({ ok: false, reason, pagesTried: tried });
  const root = siteRoot(website);
  const rejection = websiteRejection(root, firmName);
  if (!root || rejection) return fail(`saved website ${website} not used: ${rejection ?? "not a web address"}`);

  const gate = createRobotsGate(fetcher);
  const homeBlock = await gate.block(root);
  if (homeBlock) return fail(homeBlock);
  const home = await fetcher.get(root);
  tried.push(home.url);
  if (!isOk(home)) return fail(problemReason(home));
  if (!isHtml(home)) return fail("site did not open (not an HTML page)");
  const finalRejection = websiteRejection(home.url, firmName);
  if (finalRejection) return fail(`website redirects to ${hostOf(home.url)}: ${finalRejection}`);
  if (new URL(home.url).origin !== new URL(root).origin) {
    const redirectBlock = await gate.block(home.url);
    if (redirectBlock) return fail(redirectBlock);
  }

  // Page finding uses the same links as verify (scripts and hidden blocks dropped).
  const linked = findPages(extractLinks(home.body, home.url), home.url);

  if (linked.terms) {
    const termsBlock = await gate.block(linked.terms);
    if (termsBlock) return fail(`terms page could not be checked (${termsBlock})`);
    const terms = await fetcher.get(linked.terms);
    tried.push(terms.url);
    if (!isOk(terms) || !isHtml(terms)) {
      return fail(`terms page could not be read (${isOk(terms) ? "not an HTML page" : problemReason(terms)})`);
    }
    if (termsForbidAutomation(htmlToText(terms.body))) return fail("terms forbid automated access");
  }

  const pages: ScannedPage[] = [readPage(home.url, home.body)];
  const notes: string[] = [];
  if (linked.portfolio) {
    const block = await gate.block(linked.portfolio);
    if (block) notes.push(`portfolio page skipped: ${block}`);
    else {
      const res = await fetcher.get(linked.portfolio);
      tried.push(res.url);
      if (isOk(res) && isHtml(res)) pages.push(readPage(res.url, res.body));
      else notes.push(`portfolio page skipped: ${isOk(res) ? "not an HTML page" : problemReason(res)}`);
    }
  }
  return { ok: true, pages, notes };
}

export interface FirmScan {
  /** "yes" or "not_found" when the site was read; null when it could not be read. */
  found: "yes" | "not_found" | null;
  matches: WebsiteEvidence[];
  note: ScanNote;
}

/** Reads the site and looks for Voice AI startups and phrases, in code only. */
export async function scanFirm(website: string, fetcher: Fetcher, startups: readonly VoiceStartup[], now: () => Date = () => new Date(), firmName: string | null = null): Promise<FirmScan> {
  const read = await readFirmSite(website, fetcher, firmName);
  const checkedAt = now().toISOString();
  if (!read.ok) {
    return { found: null, matches: [], note: { kind: "scan", result: "unread", reason: read.reason, pages: read.pagesTried, checked_at: checkedAt } };
  }
  const pages = read.pages.map((p) => p.url);
  const matches = findVoiceMatches(read.pages, startups);
  if (matches.length > 0) {
    return { found: "yes", matches, note: { kind: "scan", result: "yes", reason: read.notes.join("; ") || null, pages, checked_at: checkedAt } };
  }
  const text = read.pages.reduce((n, p) => n + p.text.length, 0);
  if (text < MIN_READABLE_TEXT) {
    const reason = "site has no readable text (it may need JavaScript)";
    return { found: null, matches: [], note: { kind: "scan", result: "unread", reason, pages, checked_at: checkedAt } };
  }
  return { found: "not_found", matches, note: { kind: "scan", result: "not_found", reason: read.notes.join("; ") || null, pages, checked_at: checkedAt } };
}

// --- Parallel sites, 2 s per host -------------------------------------------------

/**
 * Wraps fetch so requests to the same host (www ignored) run one at a time, at least
 * minDelayMs apart, whichever fetcher sends them (two firms can share a host, or redirect to one).
 */
export function createHostGate(minDelayMs: number, fetchImpl: typeof fetch = fetch): typeof fetch {
  const tails = new Map<string, Promise<void>>();
  const lastAt = new Map<string, number>();
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const previous = tails.get(host) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const tail = previous.then(() => mine);
    tails.set(host, tail);
    await previous;
    try {
      const wait = (lastAt.get(host) ?? 0) + minDelayMs - Date.now();
      if (wait > 0) await sleep(wait);
      return await fetchImpl(input, init);
    } finally {
      lastAt.set(host, Date.now());
      release();
      if (tails.get(host) === tail) tails.delete(host);
    }
  };
}

/** Groups firms by website host, so the firms of one site share one fetcher, one after another. */
export function groupBySite<T extends { website: string }>(firms: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const firm of firms) {
    const key = hostOf(firm.website) ?? firm.website;
    const list = groups.get(key);
    if (list) list.push(firm);
    else groups.set(key, [firm]);
  }
  return [...groups.values()];
}

/** Runs the jobs with at most `concurrency` at a time, in order of the list. */
export async function runPool<T>(jobs: readonly T[], concurrency: number, work: (job: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) await work(jobs[next++]);
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, jobs.length)) }, worker));
}
