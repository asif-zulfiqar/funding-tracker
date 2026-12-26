// Zero-cost guards for collection. We must spend nothing:
// - search only through enable_search with search_strategy "max" (free until 10 January 2027,
//   UTC+8, per Alibaba's notice of 9 December 2026: https://www.alibabacloud.com/en/notice/detail?id=2376);
// - never the paid "agent" / "agent_max" strategies and never the web_search tool;
// - refuse to run from 9 January 2027 (UTC+8), one day before the free period ends.

/** 9 January 2027 00:00 in UTC+8 = 8 January 2027 16:00 UTC. */
export const FREE_SEARCH_CUTOFF = new Date(Date.UTC(2027, 0, 8, 16, 0, 0));

export function isPastFreeCutoff(now: Date): boolean {
  return now.getTime() >= FREE_SEARCH_CUTOFF.getTime();
}

/** Returns an explanation if AI_BASE_URL is not a native DashScope URL ending in /api/v1, else null. */
export function checkBaseUrl(url: string | undefined): string | null {
  const value = url?.trim().replace(/\/+$/, "");
  if (!value) return "AI_BASE_URL is not set.";
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return "AI_BASE_URL is not a valid URL.";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "AI_BASE_URL must start with https://.";
  if (parsed.pathname.endsWith("/api/v1")) return null;
  if (/\/compatible-mode\/v1$/.test(parsed.pathname)) {
    return "AI_BASE_URL ends with /compatible-mode/v1 (the OpenAI-compatible API). Replace /compatible-mode/v1 with /api/v1, keeping the same host.";
  }
  return "AI_BASE_URL must end with /api/v1 (the native DashScope API), e.g. https://<host>/api/v1.";
}

/** Keys and values that would make a request paid. */
const FORBIDDEN_STRATEGIES = new Set(["agent", "agent_max"]);

/**
 * Throws if a request body could be billed for search: a search_strategy other than
 * "max"/"turbo", any "agent"/"agent_max" value, any tools list, or a web_search tool.
 * Called on every request before it is sent.
 */
export function assertFreeRequest(body: unknown): void {
  const problems: string[] = [];
  const walk = (value: unknown, path: string) => {
    if (typeof value === "string") {
      if (FORBIDDEN_STRATEGIES.has(value)) problems.push(`${path} is "${value}"`);
      if (value === "web_search") problems.push(`${path} uses the web_search tool`);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, `${path}[${i}]`));
      return;
    }
    if (typeof value === "object" && value !== null) {
      for (const [key, v] of Object.entries(value)) {
        const here = path ? `${path}.${key}` : key;
        if (key === "tools") problems.push(`${here} is not allowed`);
        if (key === "search_strategy" && v !== "max" && v !== "turbo") {
          problems.push(`${here} must be "max", got ${JSON.stringify(v)}`);
        }
        walk(v, here);
      }
    }
  };
  walk(body, "");
  if (problems.length > 0) throw new Error(`Refusing a request that could be paid: ${problems.join("; ")}`);
}
