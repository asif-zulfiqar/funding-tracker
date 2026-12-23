// Keyword filter and de-duplication for GDELT Article List (GAL) records.
// Pure functions, no I/O, so they can be unit tested (see gal-filter.test.ts).

export interface GalArticle {
  date?: string;
  url?: string;
  domain?: string;
  title?: string;
  desc?: string;
  lang?: string;
  [key: string]: unknown;
}

// --- Seed ------------------------------------------------------------------

const PRE_SEED_RE = /\bpre[-\s]?seed\b/i; // pre-seed, preseed, pre seed
const SEED_RE = /\bseed\b/gi; // "seeds", "seeded", "seedling" are other words and do not match

// "seed" followed by one of these is not about funding (seed oil, seed bank, ...).
const NON_FUNDING_AFTER_SEED = new Set([
  "oil", "oils", "bank", "banks", "vault", "vaults", "variety", "varieties", "potato",
  "potatoes", "corn", "catalog", "catalogue", "library", "libraries", "phrase", "phrases",
  "germination", "packet", "packets", "pod", "pods", "cake", "cakes",
]);

// "seed" after a ranking is sports (top seed, No. 1 seed, second seed, 3rd seed).
const SPORTS_BEFORE_SEED_RE =
  /(?:\btop|\bno\.?\s*\d+|\bnumber\s+\w+|\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth)|\b\d+(?:st|nd|rd|th))[\s-]*$/i;

/** True if the text mentions seed or pre-seed funding as whole words. */
export function mentionsSeed(text: string): boolean {
  if (PRE_SEED_RE.test(text)) return true;
  for (const match of text.matchAll(SEED_RE)) {
    const start = match.index;
    const end = start + match[0].length;
    const nextWord = text.slice(end).match(/^[\s-]*([a-z]+)/i)?.[1]?.toLowerCase();
    if (nextWord && NON_FUNDING_AFTER_SEED.has(nextWord)) continue;
    if (SPORTS_BEFORE_SEED_RE.test(text.slice(Math.max(0, start - 25), start))) continue;
    return true;
  }
  return false;
}

// --- Funding and AI words --------------------------------------------------

// Inflected forms are listed explicitly. Base forms like "raise", "secure" and "close"
// are left out on purpose: "secure AI platform" and "close to" are not about funding.
const FUNDING_RE =
  /\b(?:raises|raised|raising|secures|secured|closes|closed|funding|round|investment|investments)\b/i;

// "AI", "A.I." and "LLM" are matched case-sensitively, so names like "Ai Weiwei" do not count.
const AI_UPPER_RE = /\bAI\b|\bA\.I\.|\bLLMs?\b/;
const AI_WORDS_RE = /\bartificial intelligence\b|\bvoice agents?\b|\bmachine learning\b/i;

export function mentionsFunding(text: string): boolean {
  return FUNDING_RE.test(text);
}

export function mentionsAi(text: string): boolean {
  return AI_UPPER_RE.test(text) || AI_WORDS_RE.test(text);
}

/** Title and desc joined, the text the filter looks at. */
export function articleText(article: GalArticle): string {
  return [article.title, article.desc].filter((s) => typeof s === "string" && s).join(" \n ");
}

/** Keep an article only if it is English and its title + desc mention seed, funding and AI. */
export function matchesFilter(article: GalArticle): boolean {
  if (article.lang !== "en") return false;
  const text = articleText(article);
  return mentionsSeed(text) && mentionsFunding(text) && mentionsAi(text);
}

// --- De-duplication --------------------------------------------------------

/** URL key for de-duplication: no protocol, no #hash, no utm_* parameters, no trailing slash. */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    for (const key of [...u.searchParams.keys()]) {
      if (key.toLowerCase().startsWith("utm_")) u.searchParams.delete(key);
    }
    const pathname = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "";
    const search = u.searchParams.toString();
    return `${u.hostname.replace(/^www\./, "")}${pathname}${search ? `?${search}` : ""}`;
  } catch {
    return url.trim();
  }
}

/** Keeps the first article for each normalized URL. */
export function dedupeByUrl<T>(items: readonly T[], getUrl: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = normalizeUrl(getUrl(item));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Lower case, outlet suffix removed ("... - TechCrunch", "... | Yahoo"), punctuation removed. */
export function normalizeTitle(title: string): string {
  let t = title.trim();
  const suffix = t.match(/\s+[|\-–—]\s+([^|\-–—]+)$/);
  if (suffix && suffix[1].trim().split(/\s+/).length <= 4) t = t.slice(0, suffix.index);
  return t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}$]+/gu, " ")
    .trim();
}

function tokens(normalizedTitle: string): Set<string> {
  return new Set(normalizedTitle.split(" ").filter(Boolean));
}

/** Share of words two titles have in common (Jaccard similarity, 0 to 1). */
export function titleSimilarity(a: string, b: string): number {
  const ta = tokens(normalizeTitle(a));
  const tb = tokens(normalizeTitle(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const word of ta) if (tb.has(word)) shared++;
  return shared / (ta.size + tb.size - shared);
}

export const NEAR_DUPLICATE_THRESHOLD = 0.8;

/** Groups items whose titles are nearly identical. Each group's first item is its representative. */
export function groupNearDuplicates<T>(
  items: readonly T[],
  getTitle: (item: T) => string,
  threshold = NEAR_DUPLICATE_THRESHOLD,
): T[][] {
  const groups: { title: string; items: T[] }[] = [];
  for (const item of items) {
    const title = getTitle(item);
    const group = normalizeTitle(title)
      ? groups.find((g) => titleSimilarity(g.title, title) >= threshold)
      : undefined;
    if (group) group.items.push(item);
    else groups.push({ title, items: [item] });
  }
  return groups.map((g) => g.items);
}
