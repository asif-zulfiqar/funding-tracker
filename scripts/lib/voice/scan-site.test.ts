// scan:voice against a fake local web server. No real website is opened and no AI is called.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createFetcher } from "../../../shared/lib/verify/fetcher.ts";
import type { VoiceStartup } from "./match.ts";
import { createHostGate, groupBySite, runPool, scanFirm, type FirmScan } from "./scan-site.ts";
import { buildScanPatch } from "./store.ts";

interface Route {
  status?: number;
  type?: string;
  body?: string;
}
type Site = Record<string, Route>;

const sites = new Map<string, Site>();
const hits: { host: string; path: string; at: number }[] = [];
let server: Server;
let base: string;

before(async () => {
  server = createServer((req: IncomingMessage, res) => {
    const host = String(req.headers["x-test-host"]);
    const path = req.url ?? "/";
    hits.push({ host, path, at: Date.now() });
    const route = sites.get(host)?.[path];
    if (!route) {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    res.writeHead(route.status ?? 200, { "content-type": route.type ?? "text/html; charset=utf-8" });
    res.end(route.body ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

/** Sends https://<host>/<path> to the fake server, keeping the fake host name. */
const routedFetch: typeof fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const headers = new Headers(init?.headers);
  headers.set("x-test-host", url.hostname);
  return fetch(`${base}${url.pathname}${url.search}`, { ...init, headers });
};

const fetcher = (minDelayMs = 20, fetchImpl: typeof fetch = routedFetch) =>
  createFetcher({ allowPrivateHosts: true, minDelayMs, timeoutMs: 2_000, fetchImpl });
const hitsFor = (host: string) => hits.filter((h) => h.host === host).map((h) => h.path);
const NOW = () => new Date("2026-12-24T09:00:00Z");

const STARTUPS: VoiceStartup[] = [
  { name: "Color", domain: "color.example", match: "link" },
  { name: "Speakwell", domain: "speakwell.example", match: "name" },
];
const FILLER = "<p>We are an early-stage venture firm backing founders from day one, with hands-on support, a wide network and patient capital across many sectors and markets. Our partners have built and sold companies, and we stay with founders from the first cheque to the next round.</p>";
const page = (body: string, nav = "") => `<!doctype html><html><head><title>Fund</title></head><body><nav>${nav}</nav>${FILLER}${body}</body></html>`;
const NAV = '<a href="/portfolio">Portfolio</a><a href="/about">About</a><a href="/contact">Contact</a>';

function site(overrides: Site = {}): Site {
  return {
    "/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /private\n" },
    "/": { body: page("<p>Invoice AI and payments are a focus.</p>", NAV) },
    // The Color logo link sits in a noscript block: read from the raw HTML.
    "/portfolio": { body: page('<noscript><a href="https://www.color.example/"><img alt=""></a></noscript><p>We backed Speakwell.</p>') },
    "/about": { body: page("<p>voice ai</p>") },
    ...overrides,
  };
}

test("reads robots.txt, home and portfolio only; finds startups by link and by name", async () => {
  const host = "alpha.example";
  sites.set(host, site());
  const scan = await scanFirm(`https://${host}/`, fetcher(), STARTUPS, NOW);
  assert.equal(scan.found, "yes");
  assert.deepEqual(hitsFor(host), ["/robots.txt", "/", "/portfolio"]); // no about or contact page
  assert.deepEqual(scan.matches.map((m) => [m.startup, m.page_url]), [
    ["Color", `https://${host}/portfolio`],
    ["Speakwell", `https://${host}/portfolio`],
  ]);
  assert.match(scan.matches[0].snippet, /^link to https:\/\/www\.color\.example\//);
  assert.equal(scan.note.result, "yes");
  assert.deepEqual(scan.note.pages, [`https://${host}/`, `https://${host}/portfolio`]);
});

test("a phrase on the home page gives yes; nothing gives not_found", async () => {
  sites.set("beta.example", site({ "/": { body: page("<h2>We fund Voice AI and speech recognition.</h2>") } }));
  const yes = await scanFirm("https://beta.example/", fetcher(), STARTUPS, NOW);
  assert.deepEqual(yes.matches.map((m) => m.phrase), ["voice ai", "speech recognition"]);

  sites.set("gamma.example", site({ "/": { body: page("<p>Invoice AI, fintech and climate.</p>") } }));
  const none = await scanFirm("https://gamma.example/", fetcher(), STARTUPS, NOW);
  assert.equal(none.found, "not_found");
  assert.deepEqual(none.matches, []);
  assert.equal(none.note.result, "not_found");
});

test("sites that cannot be read: robots.txt, terms, blocks, JavaScript-only pages, rejected hosts", async () => {
  sites.set("robots.example", site({ "/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /\n" } }));
  const robots = await scanFirm("https://robots.example/", fetcher(), STARTUPS, NOW);
  assert.deepEqual([robots.found, robots.note.reason], [null, "blocked by robots.txt"]);
  assert.deepEqual(hitsFor("robots.example"), ["/robots.txt"]);

  sites.set("terms.example", site({
    "/": { body: page("<p>Voice AI fund</p>", `${NAV}<a href="/terms">Terms</a>`) },
    "/terms": { body: page("<p>You may not use bots, scrapers or other automated means to access this site.</p>") },
  }));
  const terms = await scanFirm("https://terms.example/", fetcher(), STARTUPS, NOW);
  assert.deepEqual([terms.found, terms.note.reason, terms.matches.length], [null, "terms forbid automated access", 0]);
  assert.deepEqual(hitsFor("terms.example"), ["/robots.txt", "/", "/terms"]);

  sites.set("blocked.example", site({ "/": { status: 403, body: "Forbidden" } }));
  const blocked = await scanFirm("https://blocked.example/", fetcher(), STARTUPS, NOW);
  assert.match(blocked.note.reason ?? "", /^blocked or CAPTCHA \(HTTP 403\)/);

  sites.set("js.example", { "/robots.txt": { status: 404 }, "/": { body: "<html><body><div id=root></div></body></html>" } });
  const js = await scanFirm("https://js.example/", fetcher(), STARTUPS, NOW);
  assert.deepEqual([js.found, js.note.result], [null, "unread"]);
  assert.match(js.note.reason ?? "", /no readable text/);

  const rejected = await scanFirm("https://www.linkedin.com/company/x", fetcher(), STARTUPS, NOW);
  assert.match(rejected.note.reason ?? "", /linkedin\.com is a directory/);
});

const scan = (found: FirmScan["found"], startup?: string): FirmScan => ({
  found,
  matches: startup ? [{ kind: "website", startup, page_url: "https://f.example/portfolio", snippet: startup }] : [],
  note: { kind: "scan", result: found ?? "unread", reason: found ? null : "site did not open (HTTP 500)", pages: [], checked_at: "2026-12-24T09:00:00.000Z" },
});

test("saving a scan: yes is never downgraded, unread keeps voice_ai, check_status is never touched", () => {
  const deal = { kind: "deal", startup: "Speakwell", stage: "Seed", date: "2026-03", source_url: "https://news.example/a" };
  const yesSaved = { voice_ai: "yes" as const, voice_startups: ["Speakwell"], voice_evidence: [deal] };

  const notFound = buildScanPatch(yesSaved, scan("not_found"));
  assert.equal("voice_ai" in notFound, false); // stays yes
  assert.equal("check_status" in notFound, false);
  assert.equal((notFound.voice_evidence as unknown[]).length, 2); // the deal plus the scan note

  const unread = buildScanPatch({ voice_ai: "not_checked", voice_startups: null, voice_evidence: null }, scan(null));
  assert.equal("voice_ai" in unread, false);
  assert.deepEqual((unread.voice_evidence as { reason: string }[])[0].reason, "site did not open (HTTP 500)");
  assert.equal(unread.voice_checked_at, "2026-12-24T09:00:00.000Z");

  const none = buildScanPatch({ voice_ai: "not_checked", voice_startups: null, voice_evidence: null }, scan("not_found"));
  assert.equal(none.voice_ai, "not_found");

  const found = buildScanPatch({ voice_ai: "not_found", voice_startups: null, voice_evidence: null }, scan("yes", "Color"));
  assert.equal(found.voice_ai, "yes");
  assert.deepEqual(found.voice_startups, ["Color"]);

  // The same scan saved twice adds nothing the second time.
  const again = buildScanPatch({ voice_ai: "yes", voice_startups: ["Color"], voice_evidence: found.voice_evidence }, scan("yes", "Color"));
  assert.deepEqual(again.voice_evidence, found.voice_evidence);
  assert.equal("voice_startups" in again, false);
});

test("parallel sites keep at least the delay between requests to the same site", async () => {
  const delay = 250;
  const hosts = ["p1.example", "p2.example", "p3.example"];
  for (const h of hosts) sites.set(h, site());
  const gated = createHostGate(delay, routedFetch);
  const started = Date.now();
  await runPool(groupBySite(hosts.map((h) => ({ website: `https://${h}/` }))), 3, async (group) => {
    const f = fetcher(delay, gated);
    for (const firm of group) await scanFirm(firm.website, f, STARTUPS, NOW);
  });
  const elapsed = Date.now() - started;
  for (const h of hosts) {
    const times = hits.filter((x) => x.host === h).map((x) => x.at);
    assert.equal(times.length, 3); // robots.txt, home, portfolio
    for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= delay - 5, `${h}: gap ${times[i] - times[i - 1]} ms`);
  }
  // Three sites of 3 requests each, one after another, would take at least 6 delays.
  assert.ok(elapsed < delay * 5, `took ${elapsed} ms; the sites did not run in parallel`);
});

test("two firms on one host share one fetcher, and the host gate spaces even separate fetchers", async () => {
  const groups = groupBySite([
    { website: "https://shared.example/" }, { website: "https://www.shared.example/about" }, { website: "https://solo.example/" },
  ]);
  assert.deepEqual(groups.map((g) => g.length), [2, 1]);

  const delay = 200;
  sites.set("gate.example", site());
  const gated = createHostGate(delay, routedFetch);
  await Promise.all([fetcher(0, gated).get("https://gate.example/"), fetcher(0, gated).get("https://www.gate.example/")]);
  const times = hits.filter((x) => x.host === "gate.example" || x.host === "www.gate.example").map((x) => x.at);
  assert.equal(times.length, 2);
  assert.ok(times[1] - times[0] >= delay - 5, `gap ${times[1] - times[0]} ms`);
});
