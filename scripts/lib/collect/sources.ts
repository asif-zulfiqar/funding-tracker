// Reads search sources and usage from a Responses API answer, and checks that an
// item's source URL is one of the sources that search returned.

import { isPlainObject } from "./json.ts";

/**
 * URL key for comparing sources: protocol, "www.", #hash, utm_* parameters and a
 * trailing slash are ignored; host is lower case. Returns null for non-http(s) URLs.
 */
export function normalizeUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  for (const key of [...u.searchParams.keys()]) {
    if (key.toLowerCase().startsWith("utm_")) u.searchParams.delete(key);
  }
  const pathname = u.pathname.replace(/\/+$/, "");
  const search = u.searchParams.toString();
  return `${u.hostname.toLowerCase().replace(/^www\./, "")}${pathname}${search ? `?${search}` : ""}`;
}

/** Source URLs from every web_search_call item: output[].action.sources[].url, without duplicates. */
export function extractSources(output: unknown): string[] {
  if (!Array.isArray(output)) return [];
  const urls = new Set<string>();
  for (const item of output) {
    if (!isPlainObject(item) || item.type !== "web_search_call") continue;
    const action = item.action;
    if (!isPlainObject(action) || !Array.isArray(action.sources)) continue;
    for (const source of action.sources) {
      if (isPlainObject(source) && typeof source.url === "string" && source.url.trim()) {
        urls.add(source.url.trim());
      }
    }
  }
  return [...urls];
}

export type SourceSet = ReadonlySet<string>;

export function buildSourceSet(urls: readonly string[]): SourceSet {
  const set = new Set<string>();
  for (const url of urls) {
    const key = normalizeUrl(url);
    if (key) set.add(key);
  }
  return set;
}

export function isInSources(url: string, sources: SourceSet): boolean {
  const key = normalizeUrl(url);
  return key !== null && sources.has(key);
}

/**
 * Number of searches the answer used: tool_usage.web_search.num_requests, else
 * usage.x_tools.web_search.count, else the number of web_search_call items.
 */
export function countSearches(response: unknown): number {
  if (!isPlainObject(response)) return 0;
  const fromToolUsage = dig(response, ["tool_usage", "web_search", "num_requests"]);
  if (typeof fromToolUsage === "number") return fromToolUsage;
  const fromUsage = dig(response, ["usage", "x_tools", "web_search", "count"]);
  if (typeof fromUsage === "number") return fromUsage;
  const output = response.output;
  return Array.isArray(output)
    ? output.filter((i) => isPlainObject(i) && i.type === "web_search_call").length
    : 0;
}

export interface TokenUsage {
  input: number;
  output: number;
  total: number;
}

export function readTokenUsage(response: unknown): TokenUsage {
  const num = (path: string[]) => {
    const v = isPlainObject(response) ? dig(response, path) : undefined;
    return typeof v === "number" ? v : 0;
  };
  const input = num(["usage", "input_tokens"]);
  const output = num(["usage", "output_tokens"]);
  return { input, output, total: num(["usage", "total_tokens"]) || input + output };
}

/** The answer text: output_text if present, else all output_text parts of message items. */
export function readOutputText(response: unknown): string {
  if (!isPlainObject(response)) return "";
  if (typeof response.output_text === "string" && response.output_text) return response.output_text;
  if (!Array.isArray(response.output)) return "";
  const parts: string[] = [];
  for (const item of response.output) {
    if (!isPlainObject(item) || item.type !== "message" || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (isPlainObject(part) && part.type === "output_text" && typeof part.text === "string") {
        parts.push(part.text);
      }
    }
  }
  return parts.join("");
}

function dig(obj: Record<string, unknown>, path: string[]): unknown {
  let current: unknown = obj;
  for (const key of path) {
    if (!isPlainObject(current)) return undefined;
    current = current[key];
  }
  return current;
}
