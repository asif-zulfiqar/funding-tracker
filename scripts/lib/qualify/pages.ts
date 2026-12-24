// Which of an investor's own pages npm run qualify reads, besides the home page: one
// thesis / about / FAQ page and one apply / pitch page, only when the home page links them.

import type { PageLink } from "../verify/html.ts";
import { hostOf, sameSite } from "../verify/website.ts";

const FILE_EXTENSION = /\.(pdf|docx?|xlsx?|pptx?|zip|png|jpe?g|gif|svg|mp4|mp3)$/i;

// In order of preference: a thesis says most about stage, sector and geography.
const INFO_GROUPS: { path: RegExp; text: RegExp }[] = [
  {
    path: /\/(thesis|our-thesis|investment-thesis|approach|our-approach|philosophy|strategy|focus|what-we-invest-in|what-we-look-for|criteria|investment-criteria)(\/|$|\.)/i,
    text: /^(thesis|our thesis|investment thesis|approach|our approach|philosophy|strategy|focus|what we invest in|what we look for|investment criteria)$/i,
  },
  {
    path: /\/(about|about-us|who-we-are|our-story|our-firm|the-firm|firm)(\/|$|\.)/i,
    text: /^(about|about us|who we are|our story|the firm|our firm)$/i,
  },
  {
    path: /\/(faq|faqs|frequently-asked-questions)(\/|$|\.)/i,
    text: /^(faq|faqs|frequently asked questions)$/i,
  },
];

const APPLY = {
  path: /\/(apply|apply-now|application|applications|pitch|pitch-us|submit|submit-your-startup|submit-your-pitch|submit-a-pitch|get-funded|get-funding|funding-application)(\/|$|\.)/i,
  text: /^(apply|apply now|apply here|apply today|pitch|pitch us|submit|submit (your |a )?(startup|pitch|deck)|get funded|send (us )?your (pitch|deck))$/i,
};

/** Apply or pitch links worth showing the model, wherever they point (forms are often elsewhere). */
export const APPLY_LINK = /apply|pitch|submit|application|typeform\.com|airtable\.com|forms\.gle|docs\.google\.com\/forms|jotform|tally\.so|deck/i;

function best(links: readonly PageLink[], homeUrl: string, pattern: { path: RegExp; text: RegExp }): string | null {
  const home = new URL(homeUrl);
  const homeHost = hostOf(homeUrl) ?? "";
  let found: { url: string; score: number } | null = null;
  for (const link of links) {
    const host = hostOf(link.url);
    if (!host || !sameSite(host, homeHost)) continue;
    const u = new URL(link.url);
    if (FILE_EXTENSION.test(u.pathname)) continue;
    if (u.pathname.replace(/\/+$/, "") === home.pathname.replace(/\/+$/, "")) continue;
    const score = (pattern.path.test(u.pathname) ? 2 : 0) + (pattern.text.test(link.text.trim()) ? 1 : 0);
    if (score === 0) continue;
    if (!found || score > found.score || (score === found.score && link.url.length < found.url.length)) found = { url: link.url, score };
  }
  return found?.url ?? null;
}

/** The info page (thesis, else about, else FAQ) and the apply page on the same site, when linked. */
export function findQualifyPages(links: readonly PageLink[], homeUrl: string): { info: string | null; apply: string | null } {
  let info: string | null = null;
  for (const group of INFO_GROUPS) {
    info = best(links, homeUrl, group);
    if (info) break;
  }
  let apply = best(links, homeUrl, APPLY);
  if (apply && apply === info) apply = null;
  return { info, apply };
}
