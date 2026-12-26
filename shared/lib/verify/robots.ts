// robots.txt reading and matching (RFC 9309): user-agent groups, Allow/Disallow with * and $,
// longest match wins, Allow wins a tie. Crawl-delay is read too (not in the RFC, but respected).

export interface RobotsRule {
  allow: boolean;
  path: string;
}

export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
  crawlDelaySeconds: number | null;
}

/** Parses robots.txt text into groups. Unknown lines are ignored. */
export function parseRobots(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;

  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelaySeconds: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue; // rules before any user-agent line
    if (key === "allow" || key === "disallow") {
      // An empty Disallow allows everything; it adds no rule.
      if (value !== "") current.rules.push({ allow: key === "allow", path: value });
    } else if (key === "crawl-delay") {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) current.crawlDelaySeconds = seconds;
    }
  }
  return groups;
}

export interface RobotsPolicy {
  rules: RobotsRule[];
  crawlDelaySeconds: number | null;
}

/**
 * The rules for our user agent: groups naming our product token, else the "*" groups.
 * Several matching groups are combined, as the RFC says.
 */
export function policyFor(groups: readonly RobotsGroup[], productToken: string): RobotsPolicy {
  const token = productToken.toLowerCase();
  let matching = groups.filter((g) => g.agents.some((a) => a !== "*" && token.startsWith(a)));
  if (matching.length === 0) matching = groups.filter((g) => g.agents.includes("*"));
  const delays = matching.map((g) => g.crawlDelaySeconds).filter((d): d is number => d !== null);
  return {
    rules: matching.flatMap((g) => g.rules),
    crawlDelaySeconds: delays.length > 0 ? Math.max(...delays) : null,
  };
}

function ruleRegex(path: string): RegExp {
  const anchored = path.endsWith("$");
  const body = (anchored ? path.slice(0, -1) : path)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

/** Percent-encoding is compared in one form, so "/a%2fb" and "/a%2Fb" match. */
function canonicalPath(path: string): string {
  return path.replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());
}

/** True if the path (with query) may be fetched. /robots.txt itself is always allowed. */
export function isAllowed(policy: RobotsPolicy, pathAndQuery: string): boolean {
  const path = canonicalPath(pathAndQuery || "/");
  if (path === "/robots.txt") return true;
  let best: RobotsRule | null = null;
  let bestLength = -1;
  for (const rule of policy.rules) {
    if (!ruleRegex(canonicalPath(rule.path)).test(path)) continue;
    const length = rule.path.length;
    if (length > bestLength || (length === bestLength && rule.allow && !best?.allow)) {
      best = rule;
      bestLength = length;
    }
  }
  return best ? best.allow : true;
}

/** What a robots.txt answer means for the whole site. */
export type RobotsOutcome =
  | { ok: true; policy: RobotsPolicy }
  | { ok: false; reason: string };

/**
 * - 200: parse it.
 * - 404, 410 and other 4xx (except 401/403): no robots.txt, everything allowed (RFC 9309).
 * - 401/403: we are refused, so we do not go on (stricter than the RFC).
 * - 5xx or no answer: treat the site as fully disallowed (RFC 9309).
 */
export function robotsOutcome(status: number | null, body: string, productToken: string): RobotsOutcome {
  if (status === 200) return { ok: true, policy: policyFor(parseRobots(body), productToken) };
  if (status === null) return { ok: false, reason: "robots.txt could not be read (site did not answer)" };
  if (status === 401 || status === 403) return { ok: false, reason: `robots.txt refused (HTTP ${status})` };
  if (status >= 400 && status < 500) return { ok: true, policy: { rules: [], crawlDelaySeconds: null } };
  return { ok: false, reason: `robots.txt could not be read (HTTP ${status})` };
}
