// Reads an investor's own website for npm run qualify and npm run scan:fit, in order:
// 1. robots.txt first (same rules as npm run verify); every page is checked against it.
// 2. The home page; the terms page if the home page links one: a ban on automated access
//    stops here and nothing from the site is used.
// 3. At most 3 content pages: home, one thesis / about / FAQ page, one apply / pitch page
//    (only those the home page links).

import type { Fetcher } from "../verify/fetcher.ts";
import { extractLinks, htmlToText, type PageLink } from "../verify/html.ts";
import { findPages, termsForbidAutomation } from "../verify/pages.ts";
import { createRobotsGate, isHtml, isOk, MIN_READABLE_TEXT, problemReason, type RobotsRead } from "../verify/site-rules.ts";
import { hostOf, siteRoot, websiteRejection } from "../verify/website.ts";
import type { QualifyPage } from "./answers.ts";
import { APPLY_LINK, findQualifyPages } from "./pages.ts";

export const MAX_QUALIFY_PAGES = 3;

/** What was opened, kept as evidence. */
export interface SiteRecord {
  website: string | null;
  pages: { kind: "home" | "terms" | "info" | "apply"; url: string; status: number | null; used: boolean }[];
  robots: RobotsRead[];
  terms: { url: string; forbids: string | null } | null;
  /** Why nothing from the website was used, or null. */
  site_problem: string | null;
  notes: string[];
}

export interface SitePage extends QualifyPage {
  html: string;
}

/** The pages that may be used: none when record.site_problem says why the site was not read. */
export async function readInvestorSite(investor: { name: string; website: string }, fetcher: Fetcher): Promise<{ record: SiteRecord; pages: SitePage[] }> {
  const record: SiteRecord = { website: null, pages: [], robots: [], terms: null, site_problem: null, notes: [] };
  const problem = (reason: string) => {
    record.site_problem = reason;
    return { record, pages: [] };
  };

  const root = siteRoot(investor.website);
  const rejection = websiteRejection(root, investor.name);
  if (!root || rejection) return problem(`saved website ${investor.website} not used: ${rejection ?? "not a web address"}`);
  record.website = root;

  const gate = createRobotsGate(fetcher, (read) => record.robots.push(read));
  const homeBlock = await gate.block(root);
  if (homeBlock) return problem(homeBlock);
  const home = await fetcher.get(root);
  record.pages.push({ kind: "home", url: home.url, status: home.status, used: false });
  if (!isOk(home)) return problem(problemReason(home));
  if (!isHtml(home)) return problem("site did not open (not an HTML page)");
  const finalRejection = websiteRejection(home.url, investor.name);
  if (finalRejection) return problem(`website redirects to ${hostOf(home.url)}: ${finalRejection}`);
  if (new URL(home.url).origin !== new URL(root).origin) {
    const redirectBlock = await gate.block(home.url);
    if (redirectBlock) return problem(redirectBlock);
  }

  const homeLinks = extractLinks(home.body, home.url);
  const terms = findPages(homeLinks, home.url).terms;
  if (terms) {
    const termsBlock = await gate.block(terms);
    if (termsBlock) return problem(`terms page could not be checked (${termsBlock})`);
    const res = await fetcher.get(terms);
    record.pages.push({ kind: "terms", url: res.url, status: res.status, used: false });
    if (!isOk(res) || !isHtml(res)) return problem(`terms page could not be read (${isOk(res) ? "not an HTML page" : problemReason(res)})`);
    const forbids = termsForbidAutomation(htmlToText(res.body));
    record.terms = { url: res.url, forbids };
    if (forbids) return problem("terms forbid automated access");
  }
  record.pages[0].used = true;

  const applyLinks = (links: readonly PageLink[]) => links.filter((l) => APPLY_LINK.test(l.url) || APPLY_LINK.test(l.text));
  const pages: SitePage[] = [{ url: home.url, html: home.body, text: htmlToText(home.body), links: applyLinks(homeLinks) }];
  const linked = findQualifyPages(homeLinks, home.url);
  for (const kind of ["info", "apply"] as const) {
    const url = linked[kind];
    if (!url || pages.length >= MAX_QUALIFY_PAGES) continue;
    const block = await gate.block(url);
    if (block) {
      record.notes.push(`${kind} page skipped: ${block}`);
      continue;
    }
    const res = await fetcher.get(url);
    const usable = isOk(res) && isHtml(res);
    record.pages.push({ kind, url: res.url, status: res.status, used: usable });
    if (res.problem === "blocked") {
      record.notes.push(`${kind} page: ${problemReason(res)}; no more pages fetched`);
      break; // never work around a block
    }
    if (!usable) {
      record.notes.push(`${kind} page skipped: ${isOk(res) ? "not an HTML page" : problemReason(res)}`);
      continue;
    }
    pages.push({ url: res.url, html: res.body, text: htmlToText(res.body), links: applyLinks(extractLinks(res.body, res.url)) });
  }

  if (pages.reduce((n, p) => n + p.text.length, 0) < MIN_READABLE_TEXT) return problem("site has no readable text (it may need JavaScript)");
  return { record, pages };
}
