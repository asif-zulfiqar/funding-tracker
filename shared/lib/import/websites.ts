// Cleans a website cell from an imported file into a firm's site root.
// A cell may hold several values ("https://a.com; https://b.com", "a.com, @handle") or an
// email: the first value that is a real host and not a social, directory or news site is used.
// Emails, @handles and profile pages (".../@name") are never used.

import { hostOf, websiteRejection } from "../verify/website.ts";

// Hosts that websiteRejection (shared with npm run verify) does not list but that are still
// profiles or tools, not a firm's own website.
const EXTRA_REJECTED_HOSTS = [
  "threads.net", "bsky.app", "mastodon.social", "coda.io", "t.me", "wa.me", "calendly.com",
  "docsend.com", "carrd.co", "sites.google.com", "linktree.com", "beacons.ai", "angellist.co", "notion.so",
];

const HOST = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;

export type CleanWebsite =
  | { ok: true; website: string; host: string }
  | { ok: false; reason: "no website" | "only email, social or directory addresses" };

/** firmName: allows a host that is that firm's own site only (see websiteRejection). */
export function cleanWebsite(cell: string | null | undefined, firmName: string | null = null): CleanWebsite {
  const tokens = (cell ?? "")
    .split(/[\s;,|]+/)
    .map((t) => t.replace(/^[("'<[]+|[)"'>\].]+$/g, ""))
    .filter(Boolean);
  if (tokens.length === 0) return { ok: false, reason: "no website" };

  for (const token of tokens) {
    if (token.includes("@")) continue; // email, @handle or profile page
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(token);
    if (hasScheme && !/^https?:\/\//i.test(token)) continue; // mailto:, tel: and the like
    let u: URL;
    try {
      u = new URL(hasScheme ? token : `https://${token}`);
    } catch {
      continue;
    }
    const host = u.hostname.toLowerCase();
    if (!HOST.test(host) || u.username || u.password) continue;
    const website = `${u.protocol}//${host}/`;
    const bare = hostOf(website) as string;
    if (websiteRejection(website, firmName)) continue;
    if (EXTRA_REJECTED_HOSTS.some((h) => bare === h || bare.endsWith(`.${h}`))) continue;
    return { ok: true, website, host: bare };
  }
  return { ok: false, reason: "only email, social or directory addresses" };
}
