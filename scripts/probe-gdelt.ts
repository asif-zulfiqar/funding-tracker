// npm run probe:gdelt
// A small test of the GDELT DOC 2.0 API (https://www.gdeltproject.org/).
// Sends 4 requests (2 queries x 2 date windows), one at a time, prints a summary
// of each and saves the full results to data/ (git-ignored).
// It does not write to the database and does not open any article page.
// GDELT terms: free for commercial use; any use must cite GDELT and link to its website.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const ENDPOINT = "https://api.gdeltproject.org/api/v2/doc/doc";
const USER_AGENT = "funding-tracker-probe/0.1";

const QUERY_A =
  '("seed funding" OR "seed round" OR "pre-seed") ("artificial intelligence" OR "voice AI" OR "AI startup")';
const QUERY_B = `${QUERY_A} (Pakistan OR "Saudi Arabia" OR UAE OR Qatar)`;

const QUERIES = [
  { name: "A", query: QUERY_A },
  { name: "B", query: QUERY_B },
] as const;

// GDELT times are UTC, YYYYMMDDHHMMSS. Each window includes the whole of its last day.
const WINDOWS = [
  { label: "1-8 July 2026", start: "20260701000000", end: "20260708235959" },
  { label: "15-22 December 2026", start: "20261215000000", end: "20261222235959" },
] as const;

const MIN_GAP_MS = 10_000; // at least 10 s between any two requests
const RETRY_WAIT_MS = 60_000; // wait after HTTP 429 or a failed connection
const MAX_RETRIES = 3;
const TIMEOUT_MS = 60_000;
const SAMPLE_SIZE = 15;
const MAX_MESSAGE_CHARS = 2_000;

// A currency sign or code followed by a number, or a number followed by million/billion.
const MONEY_RE =
  /(?:[$€£]|\b(?:USD|EUR|GBP|AED|SAR|QAR|PKR|CAD|AUD|Rs)\.?)\s?\d|\b\d[\d,.]*\s?(?:million|billion|mn|bn)\b/i;
const SEED_RE = /\bpre[-\s]?seed\b|\bseed\b/i;
const PRE_SEED_RE = /\bpre[-\s]?seed\b/i;

interface GdeltArticle {
  url: string;
  title?: string;
  seendate?: string; // e.g. "20261222T153000Z"
  domain?: string;
  language?: string;
  sourcecountry?: string;
  [key: string]: unknown;
}

interface Attempt {
  at: string;
  httpStatus: number | null;
  contentType: string | null;
  networkError?: string;
}

type Outcome =
  | "ok" // JSON with at least one article
  | "empty" // JSON with no articles, e.g. {}
  | "text_error" // plain text reply, usually an error message (can come with status 200)
  | "invalid_json" // looked like JSON but could not be parsed
  | "http_error" // non-200 status
  | "network_error"; // no response at all

interface RequestResult {
  query: string;
  queryName: string;
  window: string;
  requestUrl: string;
  attempts: Attempt[];
  httpStatus: number | null;
  outcome: Outcome;
  message: string | null;
  articles: GdeltArticle[];
  rawBody: string | null; // kept when the body could not be read as articles
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let lastRequestAt = 0;
async function paced<T>(fn: () => Promise<T>): Promise<T> {
  const wait = lastRequestAt + MIN_GAP_MS - Date.now();
  if (lastRequestAt > 0 && wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
  return fn();
}

function buildUrl(query: string, start: string, end: string): string {
  const params = new URLSearchParams({
    query,
    mode: "artlist",
    format: "json",
    maxrecords: "250",
    sort: "datedesc",
    startdatetime: start,
    enddatetime: end,
  });
  return `${ENDPOINT}?${params.toString()}`;
}

function clip(text: string): string {
  return text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}... [cut]` : text;
}

/** Reads the body. GDELT can send errors as plain text with status 200, or {} for no results. */
function parseBody(body: string): Pick<RequestResult, "outcome" | "message" | "articles"> {
  const trimmed = body.trim();
  if (trimmed === "") return { outcome: "empty", message: "empty body", articles: [] };
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return { outcome: "text_error", message: clip(trimmed), articles: [] };
  }

  let parsed: unknown;
  let note: string | null = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch (firstError) {
    // GDELT titles sometimes contain raw control characters, which JSON forbids.
    try {
      parsed = JSON.parse(trimmed.replace(/[\u0000-\u001f]/g, " "));
      note = "JSON had raw control characters; parsed after replacing them with spaces";
    } catch {
      return {
        outcome: "invalid_json",
        message: `${(firstError as Error).message}. Body starts: ${clip(trimmed.slice(0, 300))}`,
        articles: [],
      };
    }
  }

  const articles =
    parsed && typeof parsed === "object" && Array.isArray((parsed as { articles?: unknown }).articles)
      ? ((parsed as { articles: GdeltArticle[] }).articles)
      : [];
  if (articles.length === 0) {
    return { outcome: "empty", message: note ?? `no articles; body was ${clip(trimmed)}`, articles };
  }
  return { outcome: "ok", message: note, articles };
}

async function runRequest(
  queryName: string,
  query: string,
  window: (typeof WINDOWS)[number],
): Promise<RequestResult> {
  const requestUrl = buildUrl(query, window.start, window.end);
  const attempts: Attempt[] = [];

  for (let retry = 0; ; retry++) {
    const at = new Date().toISOString();
    let response: Response;
    let body: string;
    try {
      response = await paced(() =>
        fetch(requestUrl, {
          headers: { "user-agent": USER_AGENT },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        }),
      );
      body = await response.text();
    } catch (error) {
      const err = error as Error & { cause?: { code?: string; message?: string } };
      const networkError = [err.name, err.message, err.cause?.code ?? err.cause?.message]
        .filter(Boolean)
        .join(": ");
      attempts.push({ at, httpStatus: null, contentType: null, networkError });
      // GDELT sometimes stops accepting connections for a while after a 429:
      // treat it like a 429 and wait before retrying.
      if (retry < MAX_RETRIES) {
        console.log(`  No response (${networkError}). Waiting 60 s, retry ${retry + 1} of ${MAX_RETRIES}...`);
        await sleep(RETRY_WAIT_MS);
        continue;
      }
      return {
        query, queryName, window: window.label, requestUrl, attempts,
        httpStatus: null, outcome: "network_error", message: networkError, articles: [], rawBody: null,
      };
    }

    const contentType = response.headers.get("content-type");
    attempts.push({ at, httpStatus: response.status, contentType });

    if (response.status === 429 && retry < MAX_RETRIES) {
      console.log(
        `  HTTP 429 (${clip(body.trim()) || "no message"}). Waiting 60 s, retry ${retry + 1} of ${MAX_RETRIES}...`,
      );
      await sleep(RETRY_WAIT_MS);
      continue;
    }

    const base = { query, queryName, window: window.label, requestUrl, attempts, httpStatus: response.status };
    if (response.status !== 200) {
      return {
        ...base, outcome: "http_error",
        message: clip(body.trim()) || `HTTP ${response.status} with empty body`,
        articles: [], rawBody: body,
      };
    }
    const parsed = parseBody(body);
    return { ...base, ...parsed, rawBody: parsed.outcome === "ok" ? null : body };
  }
}

function seenDateToIso(seendate: string | undefined): string | null {
  const m = seendate?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

function domainOf(article: GdeltArticle): string {
  if (article.domain) return article.domain;
  try {
    return new URL(article.url).hostname;
  } catch {
    return "?";
  }
}

function printResult(result: RequestResult): void {
  console.log(`  HTTP status: ${result.httpStatus ?? "none"} (attempts: ${result.attempts.length})`);
  console.log(`  Outcome:     ${result.outcome}`);
  if (result.message) console.log(`  Message:     ${result.message}`);

  const { articles } = result;
  const titles = articles.map((a) => a.title ?? "");
  const dates = articles
    .map((a) => seenDateToIso(a.seendate))
    .filter((d): d is string => d !== null)
    .sort();
  const withMoney = titles.filter((t) => MONEY_RE.test(t)).length;
  const withSeed = titles.filter((t) => SEED_RE.test(t)).length;
  const withPreSeed = titles.filter((t) => PRE_SEED_RE.test(t)).length;

  console.log(`  Articles:    ${articles.length}`);
  console.log(`  Oldest:      ${dates[0] ?? "-"}`);
  console.log(`  Newest:      ${dates[dates.length - 1] ?? "-"}`);
  console.log(`  Titles with a money amount:       ${withMoney}`);
  console.log(`  Titles mentioning seed/pre-seed:  ${withSeed} (pre-seed: ${withPreSeed})`);

  if (articles.length > 0) {
    console.log(`  Sample titles (first ${Math.min(SAMPLE_SIZE, articles.length)}):`);
    for (const article of articles.slice(0, SAMPLE_SIZE)) {
      console.log(`    [${domainOf(article)}] ${article.title ?? "(no title)"}`);
    }
  }
}

console.log("GDELT DOC 2.0 probe. Data: The GDELT Project, https://www.gdeltproject.org/\n");

const ranAt = new Date().toISOString();
const results: RequestResult[] = [];
let n = 0;
for (const window of WINDOWS) {
  for (const { name, query } of QUERIES) {
    n++;
    console.log(`[${n}/4] Query ${name}, ${window.label}`);
    console.log(`  Query: ${query}`);
    console.log(`  URL:   ${buildUrl(query, window.start, window.end)}`);
    const result = await runRequest(name, query, window);
    results.push(result);
    printResult(result);
    console.log("");
  }
}

const outDir = path.join("data", "gdelt-probe");
await mkdir(outDir, { recursive: true });
const outFile = path.join(outDir, `probe-${ranAt.replace(/[:.]/g, "-")}.json`);
await writeFile(
  outFile,
  JSON.stringify(
    {
      ranAt,
      endpoint: ENDPOINT,
      attribution: "The GDELT Project, https://www.gdeltproject.org/",
      results,
    },
    null,
    2,
  ),
);
console.log(`Full results saved to ${outFile}`);

const failed = results.filter((r) => r.outcome !== "ok" && r.outcome !== "empty");
console.log(
  failed.length === 0
    ? "All 4 requests got a readable answer."
    : `${failed.length} of 4 requests failed: ${failed.map((r) => `${r.queryName}/${r.window}: ${r.outcome}`).join("; ")}`,
);
process.exit(failed.length === 0 ? 0 : 1);
