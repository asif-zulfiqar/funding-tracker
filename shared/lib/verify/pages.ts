// Finding the about, portfolio, contact and terms pages among a firm's own links, reading
// a terms page for a ban on automated access, and the firm's LinkedIn company link.

import type { PageLink } from "./html.ts";
import { hostOf, sameSite } from "./website.ts";

export type PageKind = "about" | "portfolio" | "contact" | "terms";

const PATTERNS: Record<PageKind, { path: RegExp; text: RegExp }> = {
  about: {
    path: /\/(about|about-us|who-we-are|our-story|our-firm|the-firm|firm|company|team|our-team)(\/|$|\.)/i,
    text: /^(about|about us|who we are|our story|the firm|our firm|team|our team)$/i,
  },
  portfolio: {
    path: /\/(portfolio|our-portfolio|companies|portfolio-companies|investments|our-companies|startups)(\/|$|\.)/i,
    text: /^(portfolio|our portfolio|companies|portfolio companies|investments|our companies|startups)$/i,
  },
  contact: {
    path: /\/(contact|contact-us|get-in-touch|reach-us|connect)(\/|$|\.)/i,
    text: /^(contact|contact us|get in touch|reach us)$/i,
  },
  terms: {
    path: /\/(terms|terms-of-use|terms-of-service|terms-and-conditions|terms-conditions|tos|legal|website-terms)(\/|$|\.)/i,
    text: /^(terms|terms of use|terms of service|terms (and|&) conditions|legal|website terms)$/i,
  },
};

const FILE_EXTENSION = /\.(pdf|docx?|xlsx?|pptx?|zip|png|jpe?g|gif|svg|mp4|mp3)$/i;

/** The best same-site link for each kind of page, or nothing when the site does not link one. */
export function findPages(links: readonly PageLink[], homeUrl: string): Partial<Record<PageKind, string>> {
  const home = new URL(homeUrl);
  const homeHost = hostOf(homeUrl) ?? "";
  const found: Partial<Record<PageKind, { url: string; score: number }>> = {};
  for (const link of links) {
    const host = hostOf(link.url);
    if (!host || !sameSite(host, homeHost)) continue;
    const u = new URL(link.url);
    if (FILE_EXTENSION.test(u.pathname)) continue;
    if (u.pathname.replace(/\/+$/, "") === home.pathname.replace(/\/+$/, "")) continue;
    for (const kind of Object.keys(PATTERNS) as PageKind[]) {
      const { path, text } = PATTERNS[kind];
      // A matching path is a stronger sign than matching link text; shorter paths win.
      const score = (path.test(u.pathname) ? 2 : 0) + (text.test(link.text.trim()) ? 1 : 0);
      if (score === 0) continue;
      const best = found[kind];
      if (!best || score > best.score || (score === best.score && link.url.length < best.url.length)) {
        found[kind] = { url: link.url, score };
      }
    }
  }
  // "legal" pages that are about privacy only are not terms pages.
  if (found.terms && /privacy|cookie/i.test(found.terms.url)) delete found.terms;
  const out: Partial<Record<PageKind, string>> = {};
  for (const kind of Object.keys(found) as PageKind[]) out[kind] = found[kind]?.url;
  // The same URL is not fetched twice for two kinds.
  if (out.about && (out.about === out.portfolio || out.about === out.contact)) {
    if (out.about === out.portfolio) delete out.portfolio;
    if (out.about === out.contact) delete out.contact;
  }
  return out;
}

const AUTOMATION = /\b(scrap(e|es|ed|ing|er|ers)|crawl(s|ed|ing|er|ers)?|spider(s|ing)?|robots?|bots?|automated (means|access|systems?|tools?|software|programs?|scripts?|queries|devices?|processes)|data[- ]mining|harvest(ing)?|text and data mining)\b/i;
const PROHIBITION = /\b(prohibit(s|ed)?|forbid(s|den)?|not (be )?(permitted|allowed)|may not|must not|shall not|will not|agree not to|do not|don't|is strictly|without (our|the) (express |prior )?(prior )?(written )?(consent|permission|authori[sz]ation))\b/i;

/** The sentence of a terms page that bans automated access, or null when there is none. */
export function termsForbidAutomation(text: string): string | null {
  const sentences = text.replace(/\s+/g, " ").split(/(?<=[.!?;])\s+/);
  for (const sentence of sentences) {
    if (AUTOMATION.test(sentence) && PROHIBITION.test(sentence)) {
      return sentence.length > 300 ? `${sentence.slice(0, 297)}...` : sentence;
    }
  }
  return null;
}

/**
 * The firm's LinkedIn company page, taken only from a link on the firm's own pages. Personal
 * profiles (/in/) are never kept, and LinkedIn is never opened.
 */
export function linkedinCompanyUrl(links: readonly PageLink[]): string | null {
  for (const link of links) {
    let u: URL;
    try {
      u = new URL(link.url);
    } catch {
      continue;
    }
    const host = u.hostname.toLowerCase();
    if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) continue;
    const m = u.pathname.match(/^\/(company|school|showcase)\/([^/?#]+)/i);
    if (m) return `https://www.linkedin.com/${m[1].toLowerCase()}/${m[2]}`;
  }
  return null;
}
