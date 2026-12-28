// npm run scan:fit against a fake local server and a fake database. Made-up data only.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decideFit, readScan, redecideFit, SCAN_SOURCE, type FitAnswers } from "../../../shared/lib/qualify/decide.ts";
import { buildFitPatch, orderCandidates, type QualifyCandidate } from "../../../shared/lib/qualify/store.ts";
import type { QualifyResult } from "../../../shared/lib/qualify/qualify-firm.ts";
import { createFetcher } from "../../../shared/lib/verify/fetcher.ts";
import { buildFitExportRows, FIT_EXPORT_HEADER } from "./export.ts";
import { decideScan, orderScanCandidates, saveFitScan, scanInvestor, type ScanCandidate } from "./scan.ts";

const sites = new Map<string, Record<string, string>>();
const hits: string[] = [];
let server: Server;
let base: string;
before(async () => {
  server = createServer((req: IncomingMessage, res) => {
    const key = `${req.headers["x-test-host"]}${req.url}`;
    hits.push(key);
    const body = sites.get(String(req.headers["x-test-host"]))?.[req.url ?? "/"];
    res.writeHead(body === undefined ? 404 : 200, { "content-type": req.url === "/robots.txt" ? "text/plain" : "text/html" }).end(body ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
const fetcher = () => createFetcher({
  allowPrivateHosts: true, minDelayMs: 5, timeoutMs: 2_000,
  fetchImpl: (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers);
    headers.set("x-test-host", url.hostname);
    return fetch(`${base}${url.pathname}`, { ...init, headers });
  },
});

const FILLER = "<p>We are a small team of former founders and operators who enjoy long walks, good coffee and patient work with the people we meet along the way, in good years and in bad years, and we answer every message.</p>";
const candidate = (over: Partial<ScanCandidate> = {}): ScanCandidate => ({
  id: "1", name: "Acorn Ventures", type: "vc", country: null, website: "https://acorn.example/", founder_notes: null, early_deal_count: null,
  directory_data: null, created_at: "2026-12-01T00:00:00Z", ...over,
});
const now = () => new Date("2026-12-28T09:00:00Z");
const list = (values: Record<string, string[]>, format = "seed_funds") => ({ "Made up": { format, rows: [], values } });

test("reads the qualify pages, keeps sentences and pages; all four points alone are likely, never fit", async () => {
  sites.set("acorn.example", {
    "/robots.txt": "User-agent: *\nDisallow:\n",
    "/": `<nav><a href="/thesis">Thesis</a><a href="/portfolio">Portfolio</a></nav>${FILLER}<p>We lead pre-seed and seed rounds.</p>`,
    "/thesis": "<p>We back AI founders. We invest in B2B software. We invest globally.</p>",
  });
  const r = await scanInvestor(candidate(), fetcher(), now);
  assert.deepEqual(hits.filter((h) => h.startsWith("acorn.example")), ["acorn.example/robots.txt", "acorn.example/", "acorn.example/thesis"]);
  assert.equal(r.decision?.status, "likely");
  assert.equal(r.scannedAt, "2026-12-28T09:00:00.000Z");
  assert.deepEqual(r.scan.quotes.geo_scope, { value: "global", quote: "We invest globally.", page_url: "https://acorn.example/thesis" });
  for (const c of Object.values(r.scan.checks ?? {})) assert.equal(c.source, SCAN_SOURCE);
  assert.match(r.decision?.reason ?? "", /AI in its website text \(not AI-checked\)/);
  assert.doesNotMatch(r.decision?.reason ?? "", /not read/);
});

test("terms or robots.txt that refuse: the reason is saved, nothing else, no status", async () => {
  const home = `<nav><a href="/terms">Terms</a></nav>${FILLER}<p>We invest in AI at seed.</p>`;
  sites.set("terms.example", { "/robots.txt": "", "/": home, "/terms": "<p>You may not use bots or scrapers on this site.</p>" });
  sites.set("robots.example", { "/robots.txt": "User-agent: *\nDisallow: /\n", "/": home });
  for (const [host, reason] of [["terms.example", "terms forbid automated access"], ["robots.example", "blocked by robots.txt"]]) {
    const r = await scanInvestor(candidate({ website: `https://${host}/` }), fetcher(), now);
    assert.deepEqual([r.scan.site_problem, r.scan.quotes, r.decision, r.answers], [reason, {}, null, null]);
  }
  assert.ok(!hits.includes("robots.example/"));
});

const q = <T>(value: T) => ({ value, quote: "made-up sentence", page_url: "https://acorn.example/" });
const none: FitAnswers = { stages: null, aiFocus: null, b2b: null, geoScope: null, geoNote: null };
const core: FitAnswers = { ...none, stages: { ...q(["seed" as const]), only: false }, aiFocus: q("yes" as const) };
const all: FitAnswers = { ...core, b2b: q("yes" as const), geoScope: q("global" as const) };

test("status of a scan: unchecked without early stage and AI; lists and deals may add a point", () => {
  const bare = { early_deal_count: null, directory_data: null };
  assert.equal(decideScan(none, bare), null);
  assert.equal(decideScan({ ...all, aiFocus: null }, bare), null);
  assert.equal(decideScan({ ...all, stages: { ...q(["series_a" as const]), only: true } }, bare), null);
  assert.equal(decideScan(core, bare)?.status, "likely");
  assert.equal(decideScan({ ...core, geoScope: q("limited" as const) }, bare)?.status, "not_fit");
  const listed = list({ stage: ["Seed"], verticals: ["AI"] });
  assert.equal(decideScan({ ...none, b2b: q("yes" as const) }, { early_deal_count: null, directory_data: listed })?.status, "likely");
  assert.equal(decideScan(none, { early_deal_count: 3, directory_data: listed }), null); // the scan found nothing
});

const claim = (from: string) => ({ value: "yes" as const, from, text: "x" });
const directory = { early: claim("L"), ai: claim("L"), b2b: claim("L"), geography: { value: "limited" as const, from: "L", text: "Texas" } };

test("decideFit order: AI-read quote, deal, scan, list", () => {
  const d = decideFit({ answers: { ...none, geoScope: q("global" as const) }, earlyDealCount: 0, siteProblem: null, scan: core, directory });
  assert.deepEqual(Object.values(d.checks).map((c) => c.source), [SCAN_SOURCE, SCAN_SOURCE, "directory", "website"]);
  assert.equal(d.status, "fit");
  const deal = decideFit({ answers: none, earlyDealCount: 2, siteProblem: null, scan: all, directory });
  assert.deepEqual(Object.values(deal.checks).map((c) => c.source), ["deal", "deal", SCAN_SOURCE, SCAN_SOURCE]);
  const consumer = decideFit({ answers: { ...none, b2b: q("consumer_only" as const) }, earlyDealCount: 0, siteProblem: null, scan: all });
  assert.equal(consumer.status, "not_fit");
});

test("the scan alone is never fit, also after the AI read the site and found nothing", () => {
  assert.equal(decideFit({ answers: none, earlyDealCount: 0, siteProblem: null, scan: all }).status, "likely");
  assert.equal(decideFit({ answers: null, earlyDealCount: 0, siteProblem: null, scan: all }).status, "likely");
});

test("a site that refuses now: its scan is not used and is cleared; one that only did not open keeps it", () => {
  const decide = (siteProblem: string) => decideFit({ answers: null, earlyDealCount: 0, siteProblem, scan: all }).status;
  assert.deepEqual([decide("terms forbid automated access"), decide("site did not open (HTTP 500)")], ["review", "likely"]);
  const patch = (site_problem: string | null) => {
    const saved = { stages: null, ai_focus: null, b2b: null, geo_scope: null, geo_note: null, apply_url: null, check_size: null, leads_rounds: null, verticals: null };
    return buildFitPatch(saved, { status: "review", reason: "", checkedAt: "", temporary: false, fields: null, evidence: { site_problem } } as QualifyResult);
  };
  assert.equal(patch("blocked by robots.txt").fit_scan, null);
  assert.equal("fit_scan" in patch(null), false);
  assert.equal("fit_scan" in patch("site did not open (timeout)"), false);
});

const saved = { site_problem: null, quotes: { stages: core.stages, ai_focus: core.aiFocus, b2b: q("yes") }, checks: null };

test("saved scans are read back, also for redecide; damaged ones say nothing", () => {
  assert.deepEqual(readScan(JSON.parse(JSON.stringify(saved))), { ...core, b2b: q("yes") });
  for (const bad of [null, "x", []]) assert.equal(readScan(bad), null);
  assert.deepEqual(readScan({ quotes: { b2b: { value: "yes" } } }), none);
  const evidence = { fit_evidence: { site_problem: null, quotes: {}, checks: {} }, fit_reason: null, early_deal_count: null };
  assert.deepEqual([redecideFit(evidence)?.status, redecideFit({ ...evidence, fit_scan: saved })?.status], ["review", "likely"]);
});

test("scan order: early stage or AI in a list, family offices that back startups, VC firms, the rest", () => {
  const rows = [
    candidate({ id: "rest", type: null }),
    candidate({ id: "quiet office", type: "other", founder_notes: "Family office. Not stated." }),
    candidate({ id: "vc" }),
    candidate({ id: "office", type: "other", founder_notes: "Single-family office. Says it backs startups. Invests: Not stated." }),
    candidate({ id: "office row", type: "other", directory_data: { L: { format: "mapped", rows: [{ Notes: "Family office. Says it backs startups." }], values: {} } } }),
    candidate({ id: "ai list", type: "other", directory_data: list({ verticals: ["AI/ML"] }), created_at: "2026-12-05T00:00:00Z" }),
  ];
  assert.deepEqual(orderScanCandidates(rows).map((r) => r.id), ["ai list", "office", "office row", "vc", "quiet office", "rest"]);
});

test("qualify order: early stage, AI and B2B from the scan first; early stage from the scan alone is enough", () => {
  const row = (id: string, over: Partial<QualifyCandidate>): QualifyCandidate => ({
    id, name: id, type: "vc", country: null, website: null, invests_in: null, early_deal_count: null, ai_focus: null, b2b: null, directory_data: null,
    fit_scan: null, created_at: "2026-12-01T00:00:00Z", fit_status: "unchecked", fit_checked_at: null, ...over,
  });
  const rows = [
    row("deals", { early_deal_count: 9 }),
    row("listed", { directory_data: list({ stage: ["Seed"], verticals: ["AI", "B2B"] }) }),
    row("scan", { fit_scan: saved, fit_status: "likely" }),
    row("scan seed", { fit_scan: { quotes: { stages: core.stages } } }),
    row("scan ai", { fit_scan: { quotes: { ai_focus: core.aiFocus } } }),
  ];
  assert.deepEqual(orderCandidates(rows).map((r) => r.id), ["scan", "listed", "deals", "scan seed"]);
});

test("saving: the status only while unchecked, never a qualify column", async () => {
  const run = async (stillUnchecked: boolean, decided: boolean) => {
    const updates: { patch: Record<string, unknown>; filters: string[] }[] = [];
    const db = {
      from: () => ({
        update: (patch: Record<string, unknown>) => {
          const u = { patch, filters: [] as string[] };
          updates.push(u);
          const chain = {
            eq: (c: string, v: string) => { u.filters.push(`${c}=${v}`); return chain; },
            select: async () => ({ data: stillUnchecked ? [{ id: "1" }] : [], error: null }),
            then: (done: (r: { error: null }) => void) => done({ error: null }),
          };
          return chain;
        },
      }),
    } as unknown as SupabaseClient;
    const decision = decided ? decideScan(core, { early_deal_count: null, directory_data: null }) : null;
    const scan = { website: null, pages: [], robots: [], terms: null, site_problem: null, notes: [], quotes: {}, checks: null };
    const status = await saveFitScan(db, "1", { scannedAt: "now", scan, answers: core, decision });
    return { status, updates };
  };
  const first = await run(true, true);
  assert.deepEqual([first.status, first.updates.length, first.updates[0].filters], ["likely", 1, ["id=1", "fit_status=unchecked"]]);
  assert.deepEqual(Object.keys(first.updates[0].patch).sort(), ["fit_reason", "fit_scan", "fit_scanned_at", "fit_status"]);
  // Qualified meanwhile: only the scan is saved.
  const late = await run(false, true);
  assert.deepEqual([late.status, late.updates.length, Object.keys(late.updates[1].patch)], [null, 2, ["fit_scanned_at", "fit_scan"]]);
  assert.deepEqual((await run(true, false)).updates.map((u) => Object.keys(u.patch)), [["fit_scanned_at", "fit_scan"]]);
});

test("export:fit shows what a scan-only status was decided on", () => {
  const decision = decideScan(core, { early_deal_count: null, directory_data: null });
  const [, line] = buildFitExportRows([{
    name: "Acorn", type: "vc", country: null, website: null, apply_url: null, stages: null, ai_focus: null, b2b: null, geo_scope: null, geo_note: null,
    early_deal_count: null, early_startups: null, last_early_deal: null, fit_status: "likely", fit_reason: "likely", fit_evidence: null,
    fit_scan: { ...saved, checks: decision?.checks },
  }]);
  const cell = (h: string) => line[FIT_EXPORT_HEADER.indexOf(h)];
  assert.deepEqual([cell("stages"), cell("AI"), cell("points from"), cell("proof links")],
    ["seed", "yes", `early stage: ${SCAN_SOURCE}; AI: ${SCAN_SOURCE}`, "https://acorn.example/"]);
});
