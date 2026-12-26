// End-to-end checks of verifyFirm against a fake local web server and a fake model.
// No real website and no real API is called.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createFetcher, PRODUCT_TOKEN } from "../../../shared/lib/verify/fetcher.ts";
import { buildCheckPatch } from "./store.ts";
import { verifyFirm, type AskResult, type FirmToCheck, type VerifyDeps } from "../../../shared/lib/verify/verify-firm.ts";

// --- Fake web server: one server, several fake sites chosen by the x-test-host header ---------

interface Route {
  status?: number;
  type?: string;
  body?: string;
  headers?: Record<string, string>;
  hang?: boolean;
}
type Site = Record<string, Route>;

const sites = new Map<string, Site>();
const hits: { host: string; path: string; userAgent: string; at: number }[] = [];
let server: Server;
let base: string;

before(async () => {
  server = createServer((req: IncomingMessage, res) => {
    const host = String(req.headers["x-test-host"] ?? new URL(`http://${req.headers.host}`).hostname);
    const path = req.url ?? "/";
    hits.push({ host, path, userAgent: String(req.headers["user-agent"] ?? ""), at: Date.now() });
    const route = sites.get(host)?.[path];
    if (route?.hang) return; // never answers
    if (!route) {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    res.writeHead(route.status ?? 200, { "content-type": route.type ?? "text/html; charset=utf-8", ...route.headers });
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

const hitsFor = (host: string) => hits.filter((h) => h.host === host).map((h) => h.path);

function fakeAsk(answers: (prompt: string, search: boolean) => AskResult) {
  const calls: { prompt: string; search: boolean }[] = [];
  const ask = async (prompt: string, search: boolean) => {
    calls.push({ prompt, search });
    return answers(prompt, search);
  };
  return { ask, calls };
}

function deps(ask: VerifyDeps["ask"], canSearch = true): VerifyDeps {
  return {
    fetcher: createFetcher({ allowPrivateHosts: true, minDelayMs: 25, timeoutMs: 2_000, fetchImpl: routedFetch }),
    ask,
    canSearch: () => canSearch,
    now: () => new Date("2026-12-24T09:00:00Z"),
  };
}

const page = (title: string, body: string, links = "") =>
  `<!doctype html><html><head><title>${title}</title></head><body><nav>${links}</nav>${body}</body></html>`;

const NAV = `<a href="/about">About</a><a href="/portfolio">Portfolio</a><a href="/contact">Contact</a>
<a href="/terms">Terms</a><a href="https://www.linkedin.com/company/acme-ventures">LinkedIn</a>
<a href="mailto:ali@acme.example">Email</a>`;

function acmeSite(overrides: Site = {}): Site {
  return {
    "/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /admin\n" },
    "/": { body: page("Acme Ventures", "<h1>Acme Ventures</h1><p>We invest in pre-seed and seed startups building AI in Pakistan.</p>", NAV) },
    "/terms": { body: page("Terms", "<p>By using this site you agree to these terms. You may not copy our logo.</p>") },
    "/about": { body: page("About", "<p>About Acme Ventures. Our office: 12 Main Boulevard, Lahore, Pakistan. We also invest in the UAE.</p>") },
    "/portfolio": { body: page("Portfolio", "<p>Our latest investment: we led the seed round of Voxa (Nov 2026).</p>") },
    "/contact": { body: page("Contact", "<p>Write to us using the form below.</p>") },
    ...overrides,
  };
}

const goodAnswer = (host: string) =>
  JSON.stringify({
    is_this_firm: { value: true, quote: "About Acme Ventures", page_url: `https://${host}/about` },
    invests_in_startups: { value: true, quote: "We invest in pre-seed and seed startups", page_url: `https://${host}/` },
    base_country: { value: "PK", quote: "12 Main Boulevard, Lahore, Pakistan", page_url: `https://${host}/about` },
    invests_in: { value: ["PK"], quote: "startups building AI in Pakistan", page_url: `https://${host}/` },
    stages: { value: ["pre_seed", "seed"], quote: "We invest in pre-seed and seed startups", page_url: `https://${host}/` },
    focus: { value: ["ai"], quote: "startups building AI in Pakistan", page_url: `https://${host}/` },
    latest_investment: { value: "Voxa (Nov 2026)", quote: "we led the seed round of Voxa (Nov 2026)", page_url: `https://${host}/portfolio` },
  });

const firm = (host: string, extra: Partial<FirmToCheck> = {}): FirmToCheck => ({
  id: "1", name: "Acme Ventures", country: "PK", website: `https://${host}/`, ...extra,
});

// --- Tests ---------------------------------------------------------------------

test("confirmed: robots.txt first, terms before other pages, at most 4 pages, search off, quotes checked", async () => {
  const host = "acme.example";
  sites.set(host, acmeSite());
  const { ask, calls } = fakeAsk(() => ({ text: goodAnswer(host), sources: [], searches: 0 }));
  const result = await verifyFirm(firm(host), deps(ask));

  assert.equal(result.outcome, "checked");
  if (result.outcome !== "checked") return;
  assert.equal(result.status, "confirmed", result.reason);
  assert.deepEqual(hitsFor(host), ["/robots.txt", "/", "/terms", "/about", "/portfolio", "/contact"]);
  assert.equal(result.evidence.pages.filter((p) => p.used).length, 4);
  assert.ok(hits.filter((h) => h.host === host).every((h) => h.userAgent.startsWith(PRODUCT_TOKEN)));
  assert.deepEqual(calls.map((c) => c.search), [false]);
  assert.match(calls[0].prompt, /PAGE 2: https:\/\/acme\.example\/about/);
  assert.deepEqual(result.fields, {
    country: "PK", invests_in: ["PK"], stages: ["pre_seed", "seed"], focus: ["ai"], last_investment: "Voxa (Nov 2026)",
    website: null, linkedin_url: "https://www.linkedin.com/company/acme-ventures",
    contact_url: "https://acme.example/contact", portfolio_url: "https://acme.example/portfolio",
  });
  assert.equal(result.evidence.evidence_url, "https://acme.example/");
  assert.ok(!JSON.stringify(result).includes("ali@acme.example")); // no personal email saved

  // Requests are at least the minimum gap apart.
  const times = hits.filter((h) => h.host === host).map((h) => h.at);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 20, `gap ${times[i] - times[i - 1]} ms`);
});

test("blocked by robots.txt: no page is fetched and the model is not asked", async () => {
  const host = "robots-block.example";
  sites.set(host, acmeSite({ "/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /\n" } }));
  const { ask, calls } = fakeAsk(() => ({ text: "{}", sources: [], searches: 0 }));
  const result = await verifyFirm(firm(host), deps(ask));
  assert.deepEqual(result.outcome === "checked" && [result.status, result.reason], ["needs_review", "blocked by robots.txt"]);
  assert.deepEqual(hitsFor(host), ["/robots.txt"]);
  assert.equal(calls.length, 0);
});

test("robots.txt disallowing one page: that page is skipped, the rest still checked", async () => {
  const host = "robots-partial.example";
  sites.set(host, acmeSite({ "/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /portfolio\n" } }));
  const { ask } = fakeAsk(() => ({ text: goodAnswer(host), sources: [], searches: 0 }));
  const result = await verifyFirm(firm(host), deps(ask));
  assert.ok(!hitsFor(host).includes("/portfolio"));
  assert.ok(result.outcome === "checked" && result.evidence.notes.includes("portfolio page skipped: blocked by robots.txt"));
});

test("terms that forbid automated access: stop, nothing from the site is used", async () => {
  const host = "terms-ban.example";
  sites.set(host, acmeSite({
    "/terms": { body: page("Terms", "<p>You may not use any robot, spider or scraper to access this site.</p>") },
  }));
  const { ask, calls } = fakeAsk(() => ({ text: goodAnswer(host), sources: [], searches: 0 }));
  const result = await verifyFirm(firm(host), deps(ask));
  assert.ok(result.outcome === "checked");
  if (result.outcome !== "checked") return;
  assert.deepEqual([result.status, result.reason, result.fields], ["needs_review", "terms forbid automated access", null]);
  assert.deepEqual(hitsFor(host), ["/robots.txt", "/", "/terms"]);
  assert.equal(calls.length, 0);
});

test("a block or CAPTCHA page is reported and never worked around", async () => {
  const host = "captcha.example";
  sites.set(host, acmeSite({
    "/": { status: 403, body: "<html><head><title>Just a moment...</title></head><body>cf-chl-bypass</body></html>" },
  }));
  const { ask, calls } = fakeAsk(() => ({ text: "{}", sources: [], searches: 0 }));
  const result = await verifyFirm(firm(host), deps(ask));
  assert.deepEqual(result.outcome === "checked" && [result.status, result.reason], ["needs_review", "blocked or CAPTCHA (HTTP 403)"]);
  assert.deepEqual(hitsFor(host), ["/robots.txt", "/"]); // one try, no retry
  assert.equal(calls.length, 0);
});

test("site did not open: server error, and no server at all", async () => {
  const host = "down.example";
  sites.set(host, acmeSite({ "/": { status: 500, body: "oops" } }));
  const { ask } = fakeAsk(() => ({ text: "{}", sources: [], searches: 0 }));
  const r1 = await verifyFirm(firm(host), deps(ask));
  assert.deepEqual(r1.outcome === "checked" && [r1.status, r1.reason], ["needs_review", "site did not open (HTTP 500)"]);

  // A closed port: nothing answers.
  const closedPort: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return fetch(`http://127.0.0.1:1${url.pathname}`, init);
  };
  const refused = createFetcher({ allowPrivateHosts: true, minDelayMs: 0, timeoutMs: 2_000, fetchImpl: closedPort });
  const r2 = await verifyFirm(firm("nothing-here.example"), { ...deps(ask), fetcher: refused });
  assert.ok(r2.outcome === "checked" && r2.status === "needs_review" && /^site did not open/.test(r2.reason), JSON.stringify(r2));
});

test("made-up quotes are dropped, so the firm is not confirmed", async () => {
  const host = "fake-quote.example";
  sites.set(host, acmeSite());
  const answer = JSON.parse(goodAnswer(host));
  answer.invests_in_startups.quote = "We are the leading seed investor in Asia";
  answer.base_country = { value: "PK", quote: "Headquartered in Karachi, Pakistan", page_url: `https://${host}/about` };
  const { ask } = fakeAsk(() => ({ text: JSON.stringify(answer), sources: [], searches: 0 }));
  const result = await verifyFirm(firm(host), deps(ask));
  assert.ok(result.outcome === "checked");
  if (result.outcome !== "checked") return;
  assert.equal(result.status, "needs_review");
  assert.equal(result.reason, "no quote shows it invests in startups; country not stated");
  assert.deepEqual(result.evidence.dropped.map((d) => d.field), ["invests_in_startups", "base_country"]);
});

test("the site of another organization: needs_review and no details saved", async () => {
  const host = "acme.example";
  const { ask } = fakeAsk(() => ({ text: goodAnswer(host), sources: [], searches: 0 }));
  const result = await verifyFirm(firm(host, { name: "Zenith Capital" }), deps(ask));
  assert.ok(result.outcome === "checked" && result.status === "needs_review" && result.reason.startsWith("name not found on the site"));
  assert.ok(result.outcome === "checked" && result.fields === null);
});

test("missing website: one free search; the site must be in that search's results", async () => {
  const host = "beta.example";
  sites.set(host, acmeSite());
  const { ask, calls } = fakeAsk((_prompt, search) =>
    search
      ? { text: JSON.stringify({ items: [{ website: `https://www.${host}`, source_url: `https://${host}/about` }] }), sources: [`https://${host}/about`, "https://www.crunchbase.com/x"], searches: 1 }
      : { text: goodAnswer(`www.${host}`), sources: [], searches: 0 },
  );
  sites.set(`www.${host}`, acmeSite());
  const result = await verifyFirm(firm(host, { website: null }), deps(ask));
  assert.deepEqual(calls.map((c) => c.search), [true, false]);
  assert.ok(result.outcome === "checked");
  if (result.outcome !== "checked") return;
  assert.equal(result.status, "confirmed", result.reason);
  assert.equal(result.searches, 1);
  assert.equal(result.fields?.website, `https://www.${host}/`);
  assert.equal(result.evidence.website_source, `https://${host}/about`);
});

test("missing website not in the search results, or Crunchbase as the website: needs_review", async () => {
  const { ask } = fakeAsk(() => ({
    text: JSON.stringify({ items: [{ website: "https://www.crunchbase.com/organization/gamma" }, { website: "https://gamma.example" }] }),
    sources: ["https://www.crunchbase.com/organization/gamma"],
    searches: 1,
  }));
  const result = await verifyFirm(firm("gamma.example", { website: null, name: "Gamma" }), deps(ask));
  assert.ok(result.outcome === "checked" && result.status === "needs_review");
  assert.match(result.outcome === "checked" ? result.reason : "", /^official website not found \(gamma\.example was not among the search results\)/);
});

test("a saved LinkedIn or Crunchbase address is not used as the website; with no searches left the firm stays unchecked", async () => {
  const { ask, calls } = fakeAsk(() => ({ text: "{}", sources: [], searches: 0 }));
  const result = await verifyFirm(firm("x", { website: "https://www.linkedin.com/company/acme" }), deps(ask, false));
  assert.deepEqual(result, { outcome: "skipped", reason: "no website and the search limit is reached", searches: 0 });
  assert.equal(calls.length, 0);
});

test("saving fills only nulls and grows invests_in", async () => {
  const host = "acme.example";
  const { ask } = fakeAsk(() => ({ text: goodAnswer(host), sources: [], searches: 0 }));
  const result = await verifyFirm(firm(host, { country: "AE" }), deps(ask));
  assert.ok(result.outcome === "checked");
  if (result.outcome !== "checked") return;
  const patch = buildCheckPatch(
    { country: "AE", invests_in: ["AE"], stages: ["seed"], focus: null, last_investment: null, website: "https://acme.example/", linkedin_url: null, contact_url: null, portfolio_url: null },
    result,
  );
  // Listed under AE, based in PK, invests in PK only per the quote: country mismatch.
  assert.equal(patch.check_status, "needs_review");
  assert.equal(patch.country, undefined); // known value kept
  assert.equal(patch.stages, undefined);
  assert.deepEqual(patch.invests_in, ["AE", "PK"]);
  assert.deepEqual(patch.focus, ["ai"]);
  assert.equal(patch.checked_at, "2026-12-24T09:00:00.000Z");
});

// --- The fetcher on its own --------------------------------------------------------

test("fetcher: timeout, size limit, redirects, and private addresses refused outside tests", async () => {
  sites.set("127.0.0.1", {
    "/slow": { hang: true },
    "/big": { body: "x".repeat(5_000) },
    "/old": { status: 301, headers: { location: "/new" } },
    "/new": { body: "<p>new</p>" },
  });
  const fetcher = createFetcher({ allowPrivateHosts: true, minDelayMs: 0, timeoutMs: 200, maxBytes: 1_000 });
  const slow = await fetcher.get(`${base}/slow`);
  assert.equal(slow.problem, "timeout");
  assert.equal((await fetcher.get(`${base}/big`)).body.length, 1_000);
  const moved = await fetcher.get(`${base}/old`);
  assert.deepEqual([moved.url, moved.status, moved.body], [`${base}/new`, 200, "<p>new</p>"]);

  const before = hits.length;
  const strict = createFetcher({ minDelayMs: 0 });
  const refused = await strict.get(`${base}/new`);
  assert.equal(refused.problem, "refused_host");
  assert.equal(hits.length, before); // no request was sent
});
