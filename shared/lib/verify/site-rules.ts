// The website rules shared by npm run verify and npm run scan:voice: robots.txt is read once
// per site (origin) before any of its pages, every page is checked against it, its
// crawl-delay is respected (a site asking for more than 30 s is not read), and a block,
// CAPTCHA or failed page is reported with a clear reason, never worked around.

import type { Fetcher, FetchResult } from "./fetcher.ts";
import { PRODUCT_TOKEN } from "./fetcher.ts";
import { isAllowed, robotsOutcome, type RobotsPolicy } from "./robots.ts";

export const MAX_CRAWL_DELAY_SECONDS = 30;
/** Less visible text than this means the site probably needs JavaScript. */
export const MIN_READABLE_TEXT = 200;

export interface RobotsRead {
  url: string;
  status: number | null;
  crawl_delay: number | null;
}

export interface RobotsGate {
  /** null when the URL may be fetched, else the reason it may not. */
  block(url: string): Promise<string | null>;
}

/** Reads robots.txt through the fetcher, once per origin; onRead reports each robots.txt read. */
export function createRobotsGate(fetcher: Fetcher, onRead: (read: RobotsRead) => void = () => {}): RobotsGate {
  const policies = new Map<string, RobotsPolicy | string>();
  const robotsFor = async (url: string): Promise<RobotsPolicy | string> => {
    const origin = new URL(url).origin;
    const known = policies.get(origin);
    if (known !== undefined) return known;
    const robotsUrl = `${origin}/robots.txt`;
    const res = await fetcher.get(robotsUrl);
    let value: RobotsPolicy | string;
    if (res.problem === "blocked") value = `blocked or CAPTCHA on robots.txt (HTTP ${res.status ?? "?"})`;
    else if (res.problem) value = `site did not open (${res.detail ?? res.problem})`;
    else {
      const outcome = robotsOutcome(res.status, res.body, PRODUCT_TOKEN);
      value = outcome.ok ? outcome.policy : outcome.reason;
    }
    onRead({ url: robotsUrl, status: res.status, crawl_delay: typeof value === "string" ? null : value.crawlDelaySeconds });
    if (typeof value !== "string" && value.crawlDelaySeconds !== null && value.crawlDelaySeconds > MAX_CRAWL_DELAY_SECONDS) {
      value = `robots.txt asks for ${value.crawlDelaySeconds} s between requests, more than this check waits`;
    }
    if (typeof value !== "string") fetcher.setDelaySeconds(value.crawlDelaySeconds ?? 0);
    policies.set(origin, value);
    return value;
  };
  return {
    async block(url: string): Promise<string | null> {
      const policy = await robotsFor(url);
      if (typeof policy === "string") return policy;
      const u = new URL(url);
      return isAllowed(policy, `${u.pathname}${u.search}`) ? null : "blocked by robots.txt";
    },
  };
}

export function problemReason(result: FetchResult): string {
  if (result.problem === "blocked") return `blocked or CAPTCHA (HTTP ${result.status ?? "?"})`;
  if (result.problem) return `site did not open (${result.detail ?? result.problem})`;
  return `site did not open (HTTP ${result.status})`;
}

export const isHtml = (r: FetchResult) => r.contentType === "" || /text\/html|application\/xhtml\+xml/.test(r.contentType);
export const isOk = (r: FetchResult) => r.problem === null && r.status !== null && r.status >= 200 && r.status < 300;
