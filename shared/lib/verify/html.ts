// Plain text and links from an HTML page, without a parser dependency. Good enough for
// reading a firm's own pages; scripts, styles and hidden templates are dropped.

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", copy: "©", reg: "®", trade: "™",
  middot: "·", bull: "•", eacute: "é", egrave: "è", aacute: "á", uuml: "ü", ouml: "ö", auml: "ä",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match;
  });
}

const DROP_BLOCKS = /<(script|style|noscript|template|svg|iframe|object|canvas)\b[\s\S]*?<\/\1\s*>/gi;
const BLOCK_TAGS =
  /<\/?(p|div|section|article|header|footer|nav|main|aside|li|ul|ol|h[1-6]|br|hr|tr|td|th|table|address|blockquote|form|figure|figcaption|dd|dt|dl)\b[^>]*>/gi;

/** Visible text: one line per block, spaces collapsed. */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<head\b[\s\S]*?<\/head\s*>/i, (head) => {
      const title = head.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
      return title ? `\n${title[1]}\n` : "\n";
    })
    .replace(DROP_BLOCKS, " ")
    .replace(BLOCK_TAGS, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(text)
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

export function pageTitle(html: string): string | null {
  const m = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  const title = m ? decodeEntities(m[1]).replace(/\s+/g, " ").trim() : "";
  return title || null;
}

export interface PageLink {
  /** Absolute URL without #hash; mailto: and tel: links are left out. */
  url: string;
  text: string;
}

function attribute(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? "").trim() : null;
}

/**
 * Links of the page. Personal contact links (mailto:, tel:) are never returned.
 * By default links inside scripts, styles, noscript, templates and the like are dropped;
 * keepAllBlocks reads them too (npm run scan:voice, for logos in noscript or templates).
 */
export function extractLinks(html: string, pageUrl: string, options: { keepAllBlocks?: boolean } = {}): PageLink[] {
  const links: PageLink[] = [];
  const seen = new Set<string>();
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, " ");
  const cleaned = options.keepAllBlocks ? withoutComments : withoutComments.replace(DROP_BLOCKS, " ");
  for (const m of cleaned.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = attribute(` ${m[1]}`, "href");
    if (!href) continue;
    let url: URL;
    try {
      url = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    url.hash = "";
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() ||
      attribute(` ${m[1]}`, "aria-label") || attribute(` ${m[1]}`, "title") || "";
    const key = `${url.href}|${text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ url: url.href, text });
  }
  return links;
}
