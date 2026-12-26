// Checks that an item's source URL is one of the search results that the same call returned
// (output.search_info.search_results in the DashScope answer).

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
