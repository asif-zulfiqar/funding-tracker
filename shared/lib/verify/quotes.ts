// Quote checks: every answer from the model must carry a short quote that really exists in
// the text we fetched from the page it names. Answers that fail are dropped.

import { normalizeUrl } from "../collect/sources.ts";

export const MIN_QUOTE_LENGTH = 8;
export const MAX_QUOTE_LENGTH = 300;

/** Lower case, typographic quotes and dashes made plain, spaces collapsed. */
export function normalizeForQuote(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u200b-\u200d\ufeff\u00ad]/g, "")
    .replace(/[‘’‚‛′`]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export interface FetchedPage {
  url: string;
  /** Visible text from htmlToText. */
  text: string;
}

export type QuoteCheck = { ok: true; pageUrl: string } | { ok: false; reason: string };

/** Checks one quote against the page the model says it came from. */
export function checkQuote(quote: unknown, pageUrl: unknown, pages: readonly FetchedPage[]): QuoteCheck {
  if (typeof quote !== "string" || typeof pageUrl !== "string") return { ok: false, reason: "no quote or page_url" };
  const q = normalizeForQuote(quote);
  if (q.length < MIN_QUOTE_LENGTH) return { ok: false, reason: "quote too short" };
  if (q.length > MAX_QUOTE_LENGTH) return { ok: false, reason: "quote too long" };
  const key = normalizeUrl(pageUrl);
  const page = pages.find((p) => normalizeUrl(p.url) === key);
  if (!key || !page) return { ok: false, reason: `page_url ${pageUrl} is not a page we fetched` };
  if (!normalizeForQuote(page.text).includes(q)) return { ok: false, reason: "quote not found on that page" };
  return { ok: true, pageUrl: page.url };
}
