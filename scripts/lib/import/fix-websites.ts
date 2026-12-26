// npm run fix:websites: saved websites that websiteRejection now refuses (directories, social
// sites, podcasts, unrelated companies). Pure, so it can be tested.

import { hostOf, websiteRejection } from "../../../shared/lib/verify/website.ts";

export interface SavedWebsite {
  id: string;
  name: string;
  website: string;
}

export interface WebsiteFix extends SavedWebsite {
  host: string;
  reason: string;
}

/** The saved websites to clear, with the reason websiteRejection gives. */
export function planWebsiteFixes(rows: readonly SavedWebsite[]): WebsiteFix[] {
  const fixes: WebsiteFix[] = [];
  for (const row of rows) {
    const reason = websiteRejection(row.website, row.name);
    if (reason) fixes.push({ ...row, host: hostOf(row.website) ?? row.website, reason });
  }
  return fixes;
}

/** Fixes counted per host, most first. */
export function countByHost(fixes: readonly WebsiteFix[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const f of fixes) counts.set(f.host, (counts.get(f.host) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
