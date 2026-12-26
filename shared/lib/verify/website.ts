// Which address can be a firm's own website, and finding it with one free search.
// Directories, databases, news sites, social networks, Crunchbase and LinkedIn are never
// accepted as a firm's website.

import { isPlainObject } from "../collect/json.ts";
import { normalizeName } from "../collect/names.ts";

// Hosts (and their subdomains) that are never a firm's own website.
const REJECTED_HOSTS = [
  // company databases and directories
  "crunchbase.com", "pitchbook.com", "cbinsights.com", "tracxn.com", "dealroom.co", "wellfound.com",
  "angel.co", "angellist.com", "f6s.com", "signal.nfx.com", "openvc.app", "vcsheet.com", "visible.vc",
  "golden.com", "owler.com", "zoominfo.com", "apollo.io", "rocketreach.co", "craft.co", "privco.com",
  "startupblink.com", "seedtable.com", "failory.com", "magnitt.com", "growjo.com", "datanyze.com",
  "dnb.com", "bloomberg.com", "glassdoor.com", "indeed.com", "clutch.co", "g2.com", "producthunt.com",
  "eu-startups.com", "startupranking.com", "gust.com", "ycombinator.com", "vcguide.co", "fundz.net",
  // social networks and hosting
  "linkedin.com", "facebook.com", "twitter.com", "x.com", "instagram.com", "youtube.com", "tiktok.com",
  "medium.com", "substack.com", "github.com", "wikipedia.org", "wikiwand.com", "google.com", "bing.com",
  "linktr.ee", "about.me", "notion.site", "wixsite.com", "wordpress.com", "blogspot.com",
  "podcasts.apple.com", "open.spotify.com", "snapchat.com", "carta.com", "view.ceros.com",
  // unrelated companies that were saved as a firm's website by mistake
  "arkpes.com", "netagesolutions.com", "fiscloudservices.com",
  // news and media
  "finsmes.com", "techcrunch.com", "reuters.com", "forbes.com", "businessinsider.com", "cnbc.com",
  "ft.com", "wsj.com", "theverge.com", "venturebeat.com", "sifted.eu", "techinasia.com", "wamda.com",
  "zawya.com", "menabytes.com", "arabnews.com", "gulfnews.com", "khaleejtimes.com", "thenationalnews.com",
  "gulfbusiness.com", "arabianbusiness.com", "argaam.com", "saudigazette.com.sa", "dawn.com",
  "tribune.com.pk", "pakistantoday.com.pk", "techjuice.pk", "propakistani.pk", "businessrecorder.com",
  "thenews.com.pk", "betakit.com", "smartcompany.com.au", "startupdaily.net", "uktech.news",
  "prnewswire.com", "businesswire.com", "globenewswire.com", "einpresswire.com", "yahoo.com", "msn.com",
];

// Host labels that mark a news site or a directory.
const REJECTED_LABEL = /(^|[.-])(news|times|magazine|journal|directory|database|wiki|press|media)([.-]|$)/i;

export function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** True when two hosts are the same site (equal, or one is a subdomain of the other). */
export function sameSite(a: string, b: string): boolean {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

// Rejected hosts that are one firm's own website: allowed for that firm only. The host must
// match exactly (without "www."), so news.ycombinator.com stays rejected.
const OWN_HOSTS: Record<string, ReadonlySet<string>> = {
  "ycombinator.com": new Set(["y combinator", "ycombinator", "y combinator yc"]),
};

/** Why a URL cannot be the website of the firm called firmName, or null when it can. */
export function websiteRejection(url: string | null, firmName: string | null = null): string | null {
  if (!url) return "no website";
  const host = hostOf(url);
  if (!host) return "not a web address";
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || !host.includes(".")) return "not a public website";
  if (firmName && Object.hasOwn(OWN_HOSTS, host) && OWN_HOSTS[host].has(normalizeName(firmName))) return null;
  const rejected = REJECTED_HOSTS.find((h) => host === h || host.endsWith(`.${h}`));
  if (rejected) return `${rejected} is a directory, news or social site, not the firm's own website`;
  if (REJECTED_LABEL.test(host.replace(/\.[a-z]+$/, ""))) return `${host} looks like a news site or directory`;
  return null;
}

/** The site's home page (https and path dropped to "/"), or null when not usable. */
export function siteRoot(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return `${u.protocol}//${u.host}/`;
  } catch {
    return null;
  }
}

export function buildWebsitePrompt(name: string, countryName: string | null): string {
  return [
    `Find the official website of the venture capital firm "${name}"${countryName ? `, linked to ${countryName}` : ""}.`,
    "Search the web. The official website is the firm's own domain, not a profile on Crunchbase,",
    "LinkedIn, PitchBook, a news article, a directory or a social network.",
    'Answer with JSON only: {"items":[{"website":"https://...","source_url":"https://..."}]}',
    "website: the firm's own home page. source_url: the search result that shows it (often the site itself).",
    'If you cannot find it in the search results, answer {"items":[]}. Never guess a domain.',
  ].join("\n");
}

export type WebsiteSearchResult = { website: string; source: string } | { website: null; reason: string };

/**
 * Picks the firm's website from the model's answer. Accepted only if it is not a rejected
 * host and the same search returned a page on that site.
 */
export function pickWebsite(items: readonly unknown[], searchResultUrls: readonly string[], firmName: string | null = null): WebsiteSearchResult {
  let lastReason = "the search did not find an official website";
  for (const item of items) {
    if (!isPlainObject(item) || typeof item.website !== "string") continue;
    const root = siteRoot(item.website);
    const rejection = websiteRejection(root, firmName);
    if (!root || rejection) {
      lastReason = `rejected ${item.website}: ${rejection ?? "not a web address"}`;
      continue;
    }
    const host = hostOf(root) as string;
    const source = searchResultUrls.find((u) => {
      const h = hostOf(u);
      return h !== null && sameSite(h, host);
    });
    if (!source) {
      lastReason = `${host} was not among the search results`;
      continue;
    }
    return { website: root, source };
  }
  return { website: null, reason: lastReason };
}
