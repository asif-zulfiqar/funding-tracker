// The fit rules with claims from investor lists (source "directory"), and the qualify order.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readClaims } from "../directory/claims.ts";
import { decideFit, redecideFit, type FitAnswers } from "./decide.ts";
import { orderCandidates, type QualifyCandidate } from "./store.ts";

const list = (values: Record<string, string[]>, format = "no_warm_intro") => ({ "Made up": { format, rows: [], values } });
const all = list({ stage: ["Seed"], verticals: ["AI/ML", "SaaS"], geography: ["US & Canada"] });
const nothing: FitAnswers = { stages: null, aiFocus: null, b2b: null, geoScope: null, geoNote: null };
const q = <T>(value: T) => ({ value, quote: "made-up quote", page_url: "https://fund.example/" });
const decide = (data: unknown, answers: FitAnswers | null = nothing, siteProblem: string | null = null) =>
  decideFit({ answers, earlyDealCount: 0, siteProblem, directory: readClaims(data) });

test("all four points from a list: fit, each with source directory", () => {
  const d = decide(all);
  assert.equal(d.status, "fit");
  for (const point of Object.values(d.checks)) assert.equal(point.source, "directory");
  assert.match(d.reason, /pre-seed\/seed in the Made up list; AI in the Made up list; B2B in the Made up list; several regions in the Made up list$/);
});

test("the website comes first; a list only counts where the website does not say", () => {
  assert.equal(decide(all, { ...nothing, b2b: q("consumer_only" as const) }).status, "not_fit");
  assert.equal(decide(all, { ...nothing, stages: { ...q(["series_a" as const]), only: true } }).status, "not_fit");
  const d = decide(list({ stage: ["Seed"], verticals: ["AI/ML", "B2B"], geography: ["UK"] }), { ...nothing, geoScope: q("global" as const) });
  assert.deepEqual([d.status, d.checks.geography], ["fit", { value: "global", source: "website" }]);
});

test("one place in the Geography column is limited; empty or unclear is not stated; other formats never count", () => {
  const one = decide(list({ stage: ["Seed"], verticals: ["AI/ML"], geography: ["Texas"] }));
  assert.equal(one.status, "not_fit");
  assert.match(one.reason, /limited to one region \("Texas" in the Made up list\)/);
  assert.equal(decide(list({ stage: ["Seed"], verticals: ["AI/ML", "B2B"] })).status, "likely");
  assert.equal(decide(list({ stage: ["Seed"], verticals: ["AI/ML", "B2B"], geography: ["Global"] }, "seed_funds")).checks.geography.value, "not_stated");
});

test("an unread website is likely at most, whatever the lists say", () => {
  const d = decide(all, null, "site did not open");
  assert.equal(d.status, "likely");
  assert.match(d.reason, /website not read: site did not open$/);
});

test("redecide reads the lists too; damaged directory_data says nothing", () => {
  const saved = { fit_evidence: { site_problem: null, quotes: {}, checks: {} }, fit_reason: "review: AI not stated", early_deal_count: null };
  assert.equal(redecideFit(saved)?.status, "review");
  assert.equal(redecideFit({ ...saved, directory_data: all })?.status, "fit");
  for (const bad of [null, "x", [], { X: null }, { X: { values: { stage: "Seed" } } }]) assert.equal(readClaims(bad).early, null);
});

test("candidates: early deals or a list's early stage; AI and B2B first, then most early deals", () => {
  const row = (id: string, over: Partial<QualifyCandidate>): QualifyCandidate => ({
    id, name: id, type: "vc", country: null, website: null, invests_in: null, early_deal_count: null, ai_focus: null, b2b: null, directory_data: null, fit_scan: null,
    created_at: "2026-12-01T00:00:00Z", fit_status: "unchecked", fit_checked_at: null, ...over,
  });
  const rows = [
    row("later", { directory_data: list({ stage: ["Series A"], verticals: ["AI/ML", "B2B"] }) }),
    row("deals2", { early_deal_count: 2, fit_checked_at: "2026-12-03T00:00:00Z" }),
    row("seed", { directory_data: list({ stage: ["Seed"] }), fit_checked_at: "2026-12-02T00:00:00Z" }),
    row("deals9", { early_deal_count: 9, fit_checked_at: "2026-12-05T00:00:00Z" }),
    row("both", { directory_data: all, fit_checked_at: "2026-12-04T00:00:00Z" }),
    row("bothDeals", { directory_data: list({ verticals: ["SaaS"] }), early_deal_count: 1, fit_checked_at: "2026-12-06T00:00:00Z" }),
  ];
  assert.deepEqual(orderCandidates(rows).map((r) => r.id), ["bothDeals", "both", "deals9", "deals2", "seed"]);
  assert.deepEqual(orderCandidates(rows, true).map((r) => r.id), ["seed", "deals2", "both", "deals9", "bothDeals"]);
});
