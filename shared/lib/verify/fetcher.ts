// The only code that opens a firm's website. Polite by design:
// - one request at a time, at least 2 seconds apart (longer if robots.txt asks for it);
// - 20 second timeout, at most 2 MB read, at most 5 redirects;
// - an honest User-Agent, no cookies, no JavaScript, no retries;
// - a block or CAPTCHA page is reported as blocked and never worked around;
// - private and local addresses are refused (tests turn this off for the fake server).

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const PRODUCT_TOKEN = "funding-tracker-verify";
export const USER_AGENT = `${PRODUCT_TOKEN}/0.1 (manual run; reads a VC firm's own public pages to confirm it)`;

export interface FetchResult {
  /** The URL that answered, after redirects. */
  url: string;
  /** null when there was no HTTP answer. */
  status: number | null;
  contentType: string;
  body: string;
  /** Set when the request failed or was blocked. */
  problem: "network" | "timeout" | "blocked" | "too_many_redirects" | "refused_host" | null;
  detail: string | null;
}

export interface Fetcher {
  get(url: string): Promise<FetchResult>;
  /** Raise the gap between requests (crawl-delay), never below the minimum. */
  setDelaySeconds(seconds: number): void;
  readonly requestCount: number;
}

export interface FetcherOptions {
  minDelayMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
  /** Only for tests against the local fake server. */
  allowPrivateHosts?: boolean;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const MAX_REDIRECTS = 5;

// Strong signs of a bot wall or CAPTCHA page (not a normal page that has a reCAPTCHA form).
const CHALLENGE_MARKERS = [
  /cf-chl-|challenge-platform|cf_chl_opt/i,
  /<title>\s*(just a moment|attention required|access denied|are you a robot|security check)/i,
  /verify (that )?you are (a )?human/i,
  /checking your browser before accessing/i,
  /px-captcha|captcha-delivery\.com|hcaptcha\.com\/1\/api|perimeterx/i,
  /please enable (javascript and )?cookies to continue/i,
];

export function looksBlocked(status: number | null, body: string): boolean {
  if (status === 401 || status === 403 || status === 429) return true;
  const head = body.slice(0, 50_000);
  return CHALLENGE_MARKERS.some((re) => re.test(head));
}

function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v6 = address.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return v6 === "::1" || v6 === "::" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

async function hostIsPublic(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return false;
  if (isIP(host)) return !isPrivateAddress(host);
  try {
    const addresses = await lookup(host, { all: true });
    return addresses.length > 0 && addresses.every((a) => !isPrivateAddress(a.address));
  } catch {
    return true; // the fetch itself will report the DNS failure
  }
}

async function readLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    if (total >= maxBytes) {
      await reader.cancel();
      break;
    }
  }
  const all = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, all.length - offset);
    all.set(part, offset);
    offset += part.length;
    if (offset >= all.length) break;
  }
  return new TextDecoder("utf-8").decode(all);
}

export function createFetcher(options: FetcherOptions = {}): Fetcher {
  const minDelayMs = options.minDelayMs ?? 2_000;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const doFetch = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let delayMs = minDelayMs;
  let lastAt = 0;
  let count = 0;

  async function pace(): Promise<void> {
    const wait = lastAt + delayMs - Date.now();
    if (lastAt > 0 && wait > 0) await sleep(wait);
  }

  async function once(url: URL): Promise<{ response: Response } | { problem: FetchResult["problem"]; detail: string }> {
    if (!options.allowPrivateHosts && !(await hostIsPublic(url.hostname))) {
      return { problem: "refused_host", detail: `${url.hostname} is a private or local address` };
    }
    await pace();
    count++;
    try {
      const response = await doFetch(url, {
        redirect: "manual",
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { response };
    } catch (error) {
      const name = (error as Error).name;
      if (name === "TimeoutError" || name === "AbortError") return { problem: "timeout", detail: `no answer in ${timeoutMs / 1000} s` };
      const cause = (error as { cause?: { code?: string } }).cause?.code;
      return { problem: "network", detail: cause ?? (error as Error).message };
    } finally {
      lastAt = Date.now();
    }
  }

  return {
    get requestCount() {
      return count;
    },
    setDelaySeconds(seconds: number) {
      delayMs = Math.max(minDelayMs, Math.round(seconds * 1000));
    },
    async get(startUrl: string): Promise<FetchResult> {
      let url = new URL(startUrl);
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const result = await once(url);
        if (!("response" in result)) {
          return { url: url.href, status: null, contentType: "", body: "", problem: result.problem, detail: result.detail };
        }
        const { response } = result;
        const location = response.headers.get("location");
        if (response.status >= 300 && response.status < 400 && location) {
          await response.body?.cancel();
          url = new URL(location, url);
          if (url.protocol !== "http:" && url.protocol !== "https:") {
            return { url: url.href, status: response.status, contentType: "", body: "", problem: "network", detail: "redirect to a non-web address" };
          }
          continue;
        }
        const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
        const body = await readLimited(response, maxBytes);
        const blocked = looksBlocked(response.status, body);
        return {
          url: url.href,
          status: response.status,
          contentType,
          body,
          problem: blocked ? "blocked" : null,
          detail: blocked ? `HTTP ${response.status}, looks like a block or CAPTCHA page` : null,
        };
      }
      return { url: url.href, status: null, contentType: "", body: "", problem: "too_many_redirects", detail: `more than ${MAX_REDIRECTS} redirects` };
    },
  };
}
