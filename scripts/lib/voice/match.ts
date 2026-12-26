// Finding Voice AI on a firm's own pages, in code only (no AI): known Voice AI startups from
// data/voice-startups.csv, and a short list of phrases.
//
// - match=name: the whole name, case-sensitive, in the page text, or a link to its domain.
//   Common words (Color, Arc, Alex) should be match=link, so plain text never counts.
// - match=link: only a link to its domain; rows without a domain are skipped.
// - Link domains match by exact host or a subdomain of it (www.deepgram.com for deepgram.com).
// - Phrases are case-insensitive and whole words: "invoice ai" is not "voice ai".

import type { PageLink } from "../../../shared/lib/verify/html.ts";
import type { WebsiteEvidence } from "../../../shared/lib/voice/evidence.ts";

export const VOICE_STARTUPS_FILE = "data/voice-startups.csv";
const SNIPPET_MAX = 200;

export interface VoiceStartup {
  name: string;
  /** Lower-case host without www, or null. */
  domain: string | null;
  match: "name" | "link";
}

export interface StartupList {
  startups: VoiceStartup[];
  skipped: { line: number; reason: string }[];
}

const HOST = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;

/** "https://www.Deepgram.com/x" -> "deepgram.com"; null when it is not a host name. */
export function cleanDomain(raw: string): string | null {
  const host = raw.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").split(/[/?#:]/)[0].replace(/^www\./, "").replace(/\.$/, "");
  return HOST.test(host) ? host : null;
}

/** Reads the startup list (first row = header: name, domain, match). */
export function planStartups(rows: string[][]): StartupList {
  if (rows.length === 0) throw new Error("the file is empty");
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const missing = ["name", "domain", "match"].filter((c) => !header.includes(c));
  if (missing.length > 0) throw new Error(`missing column(s): ${missing.join(", ")}. The first line must be: name,domain,match`);
  const [nameCol, domainCol, matchCol] = ["name", "domain", "match"].map((c) => header.indexOf(c));
  const list: StartupList = { startups: [], skipped: [] };
  rows.slice(1).forEach((fields, i) => {
    const line = i + 2;
    const name = (fields[nameCol] ?? "").trim();
    const rawDomain = (fields[domainCol] ?? "").trim();
    const match = (fields[matchCol] ?? "").trim().toLowerCase();
    if (!name) return list.skipped.push({ line, reason: "no name" });
    if (match !== "name" && match !== "link") return list.skipped.push({ line, reason: `${name}: match "${match}" is not name or link` });
    const domain = rawDomain ? cleanDomain(rawDomain) : null;
    if (rawDomain && !domain) {
      if (match === "link") return list.skipped.push({ line, reason: `${name}: domain "${rawDomain}" is not a host name` });
      list.skipped.push({ line, reason: `${name}: domain "${rawDomain}" is not a host name; matched by name only` });
    }
    if (match === "link" && !domain) return list.skipped.push({ line, reason: `${name}: match=link without a domain` });
    list.startups.push({ name, domain, match });
  });
  return list;
}

// Letters or digits must not touch a match on either side.
const BEFORE = "(?<![\\p{L}\\p{N}])";
const AFTER = "(?![\\p{L}\\p{N}])";
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The whole name, case-sensitive; any run of spaces in the name matches any run of spaces. */
export function nameRegex(name: string): RegExp {
  const body = name.trim().split(/\s+/).map(escape).join("\\s+");
  return new RegExp(`${BEFORE}${body}${AFTER}`, "u");
}

export const VOICE_PHRASES: readonly { phrase: string; regex: RegExp }[] = [
  { phrase: "voice ai", source: "voice\\s+ai" },
  { phrase: "voice agent(s)", source: "voice\\s+agents?" },
  { phrase: "ai voice", source: "ai\\s+voice" },
  { phrase: "conversational voice", source: "conversational\\s+voice" },
  { phrase: "speech ai", source: "speech\\s+ai" },
  { phrase: "speech recognition", source: "speech\\s+recognition" },
  { phrase: "text-to-speech", source: "text[\\s-]+to[\\s-]+speech" },
  { phrase: "voice technology", source: "voice\\s+technology" },
].map(({ phrase, source }) => ({ phrase, regex: new RegExp(`${BEFORE}${source}${AFTER}`, "iu") }));

/** True when the host is the domain or a subdomain of it. */
export function hostMatchesDomain(host: string, domain: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return h === domain || h.endsWith(`.${domain}`);
}

/** Up to 200 characters of the text around a match, cut at spaces where possible. */
export function snippetAround(text: string, index: number, length: number): string {
  const flat = text.replace(/\s+/g, " ");
  // Positions shift when whitespace is collapsed; recount them on the flattened text.
  const flatIndex = text.slice(0, index).replace(/\s+/g, " ").length;
  const flatLength = text.slice(index, index + length).replace(/\s+/g, " ").length;
  if (flatLength >= SNIPPET_MAX) return flat.slice(flatIndex, flatIndex + SNIPPET_MAX);
  const room = SNIPPET_MAX - flatLength;
  let start = Math.max(0, flatIndex - Math.floor(room / 2));
  let end = Math.min(flat.length, start + SNIPPET_MAX);
  start = Math.max(0, end - SNIPPET_MAX);
  // Do not start or end in the middle of a word, unless that would cut into the match.
  if (start > 0) {
    const space = flat.indexOf(" ", start);
    if (space !== -1 && space < flatIndex) start = space + 1;
  }
  if (end < flat.length) {
    const space = flat.lastIndexOf(" ", end);
    if (space > flatIndex + flatLength) end = space;
  }
  return flat.slice(start, end).trim();
}

export interface ScannedPage {
  url: string;
  /** Visible text (scripts and styles dropped). */
  text: string;
  /** Every link of the raw HTML, read before scripts and styles are dropped. */
  links: PageLink[];
}

function linkSnippet(link: PageLink): string {
  const s = link.text ? `link to ${link.url} ("${link.text}")` : `link to ${link.url}`;
  return s.length > SNIPPET_MAX ? `${s.slice(0, SNIPPET_MAX - 3)}...` : s;
}

function linkTo(page: ScannedPage, domain: string): PageLink | undefined {
  return page.links.find((link) => {
    try {
      return hostMatchesDomain(new URL(link.url).hostname, domain);
    } catch {
      return false;
    }
  });
}

/** Website evidence: each startup and each phrase at most once, on the first page that shows it. */
export function findVoiceMatches(pages: readonly ScannedPage[], startups: readonly VoiceStartup[]): WebsiteEvidence[] {
  const found: WebsiteEvidence[] = [];
  for (const startup of startups) {
    const regex = startup.match === "name" ? nameRegex(startup.name) : null;
    for (const page of pages) {
      const m = regex ? regex.exec(page.text) : null;
      if (m) {
        found.push({ kind: "website", startup: startup.name, page_url: page.url, snippet: snippetAround(page.text, m.index, m[0].length) });
        break;
      }
      const link = startup.domain ? linkTo(page, startup.domain) : undefined;
      if (link) {
        found.push({ kind: "website", startup: startup.name, page_url: page.url, snippet: linkSnippet(link) });
        break;
      }
    }
  }
  for (const { phrase, regex } of VOICE_PHRASES) {
    for (const page of pages) {
      const m = regex.exec(page.text);
      if (m) {
        found.push({ kind: "website", phrase, page_url: page.url, snippet: snippetAround(page.text, m.index, m[0].length) });
        break;
      }
    }
  }
  return found;
}
