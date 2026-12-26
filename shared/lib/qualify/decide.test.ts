// Every fit rule, with made-up quotes. Code decides; "not stated" is never yes.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { InvestorStage } from "../../constants.ts";
import type { CheckedFit } from "./answers.ts";
import { decideFit, redecideFit } from "./decide.ts";

const P = "https://fund.example/";
const q = <T>(value: T, quote = "made-up quote text") => ({ value, quote, page_url: P });

/** All four points shown on the website. */
const good = (over: Partial<CheckedFit> = {}): CheckedFit => ({
  stages: { ...q<InvestorStage[]>(["pre_seed", "seed"], "We lead pre-seed and seed rounds"), only: false },
  aiFocus: q("yes" as const, "We back AI founders"),
  b2b: q("yes" as const, "B2B software companies"),
  geoScope: q("global" as const, "We invest globally"),
  geoNote: null,
  applyUrl: null,
  checkSize: null,
  leadsRounds: null,
  verticals: null,
  dropped: [],
  ...over,
});

const decide = (answers: CheckedFit | null, earlyDealCount = 0, siteProblem: string | null = null) =>
  decideFit({ answers, earlyDealCount, siteProblem });

test("fit: no not-fit quote, early stage shown, AI yes, B2B yes, global or multi-region", () => {
  const d = decide(good());
  assert.equal(d.status, "fit");
  assert.equal(d.reason, "fit: pre-seed/seed on its website; AI on its website; B2B on its website; global on its website");
  const multi = decide(good({ geoScope: q("multi_region" as const, "Europe and North America") }));
  assert.equal(multi.status, "fit");
  assert.match(multi.reason, /several regions on its website$/);
});

test("fit: pre-seed/seed may come from an early deal instead of a quote", () => {
  const d = decide(good({ stages: null }), 2);
  assert.equal(d.status, "fit");
  assert.deepEqual(d.checks.early_stage, { value: "yes", source: "deal" });
  assert.match(d.reason, /from 2 early deal\(s\)/);
  // Later stages named without "only", plus an early deal: still fit.
  const later = decide(good({ stages: { ...q<InvestorStage[]>(["series_a"], "We lead Series A rounds"), only: false } }), 1);
  assert.equal(later.status, "fit");
});

test("not_fit: a quote says consumer only", () => {
  const d = decide(good({ b2b: q("consumer_only" as const, "We invest only in consumer brands") }), 3);
  assert.equal(d.status, "not_fit");
  assert.match(d.reason, /^not fit: consumer only \("We invest only in consumer brands"\)$/);
});

test("not_fit: a quote says only Series A or later, even with early deals", () => {
  const d = decide(good({ stages: { ...q<InvestorStage[]>(["series_a", "series_b"], "We invest from Series A onwards"), only: true } }), 4);
  assert.equal(d.status, "not_fit");
  assert.deepEqual(d.checks.early_stage, { value: "later_only", source: "website" });
  assert.match(d.reason, /only Series A or later/);
  // "only" next to an early stage is not later-only.
  const early = decide(good({ stages: { ...q<InvestorStage[]>(["seed"], "We only invest at seed"), only: true } }));
  assert.equal(early.status, "fit");
});

test("not_fit: a quote says limited to one region; all not-fit points are listed", () => {
  const d = decide(good({
    geoScope: q("limited" as const, "We invest only in Texas"),
    geoNote: q("Texas", "We invest only in Texas"),
    b2b: q("consumer_only" as const, "Consumer companies only"),
  }));
  assert.equal(d.status, "not_fit");
  assert.match(d.reason, /consumer only .*; limited to one region: Texas/);
});

test("AI may come from an early deal; B2B and geography never do", () => {
  const d = decide(good({ aiFocus: null }), 3);
  assert.equal(d.status, "fit");
  assert.deepEqual(d.checks.ai, { value: "yes", source: "deal" });
  assert.match(d.reason, /AI from 3 early deal\(s\)/);
  const none = decide(good({ b2b: null, geoScope: null }), 50);
  assert.equal(none.status, "likely");
  assert.deepEqual([none.checks.b2b, none.checks.geography], [{ value: "not_stated", source: null }, { value: "not_stated", source: null }]);
});

test("likely: early stage and AI shown, the reason names what is not stated", () => {
  assert.equal(decide(good({ b2b: null })).reason, "likely: pre-seed/seed on its website; AI on its website; global on its website; B2B not stated");
  const geo = decide(good({ geoScope: null }));
  assert.deepEqual([geo.status, geo.reason], ["likely", "likely: pre-seed/seed on its website; AI on its website; B2B on its website; geography not stated"]);
  assert.match(decide(good({ b2b: null, geoScope: null })).reason, /B2B not stated; geography not stated$/);
});

test("review: early stage or AI not shown and no early deal; each missing point is named", () => {
  const d = decide(good({ stages: null, aiFocus: null, b2b: null, geoScope: null }));
  assert.equal(d.status, "review");
  assert.equal(d.reason, "review: pre-seed or seed not stated; AI not stated; B2B not stated; geography not stated");
  for (const point of Object.values(d.checks)) assert.deepEqual(point, { value: "not_stated", source: null });
  assert.deepEqual([decide(good({ aiFocus: null })).status, decide(good({ aiFocus: null })).reason], ["review", "review: AI not stated"]);
  assert.equal(decide(good({ stages: null })).reason, "review: pre-seed or seed not stated");
});

test("website not read: at most likely, and the reason says so; without early deals review", () => {
  const d = decide(null, 5, "terms forbid automated access");
  assert.equal(d.status, "likely");
  assert.match(d.reason, /; website not read: terms forbid automated access$/);
  // Even if answers were passed, nothing from an unread site counts.
  assert.equal(decide(good(), 5, "blocked by robots.txt").status, "likely");
  const none = decide(null, 0, "blocked by robots.txt");
  assert.equal(none.status, "review");
  assert.match(none.reason, /website not read: blocked by robots\.txt$/);
});

// --- Saved evidence (--redecide), in the shape saved before and after this change ---

const oldEvidence = (quotes: Record<string, unknown>, checks: unknown) => ({ website: P, quotes, checks, early_deal_count: 1, notes: ["kept"] });

test("redecide: old evidence with AI not stated moves from review to likely or fit", () => {
  const quotes = { b2b: q("yes", "B2B software"), geo_scope: q("global", "We invest globally") };
  const checks = { early_stage: "early_deal", ai_focus: false, b2b: "yes", geo_scope: "global" };
  const fit = redecideFit({ fit_evidence: oldEvidence(quotes, checks), fit_reason: "missing: AI focus not stated", early_deal_count: 4 });
  assert.equal(fit?.status, "fit");
  assert.deepEqual([fit?.evidence.early_deal_count, fit?.evidence.notes, fit?.evidence.site_problem], [4, ["kept"], null]);
  const likely = redecideFit({ fit_evidence: oldEvidence({ b2b: quotes.b2b }, checks), fit_reason: null, early_deal_count: 4 });
  assert.equal(likely?.status, "likely");
});

test("redecide: an old unread site keeps its reason, and deciding twice gives the same result", () => {
  const first = redecideFit({ fit_evidence: oldEvidence({}, null), fit_reason: "website could not be read: blocked by robots.txt", early_deal_count: 2 });
  assert.equal(first?.status, "likely");
  assert.match(first?.reason ?? "", /website not read: blocked by robots\.txt$/);
  const again = redecideFit({ fit_evidence: first?.evidence, fit_reason: first?.reason ?? null, early_deal_count: 2 });
  assert.deepEqual(again, first);
});

test("redecide: only Series A or later stays not_fit, though old evidence did not keep 'only'", () => {
  const quotes = { stages: q(["series_a"], "We invest from Series A onwards") };
  const checks = { early_stage: "later_only", ai_focus: true, b2b: "not_stated", geo_scope: "not_stated" };
  const first = redecideFit({ fit_evidence: oldEvidence(quotes, checks), fit_reason: null, early_deal_count: 2 });
  assert.equal(first?.status, "not_fit");
  assert.deepEqual(redecideFit({ fit_evidence: first?.evidence, fit_reason: null, early_deal_count: 2 }), first);
});

test("redecide: no evidence gives null; a value without a quote does not count", () => {
  assert.equal(redecideFit({ fit_evidence: null, fit_reason: null, early_deal_count: 2 }), null);
  const d = redecideFit({
    fit_evidence: oldEvidence({ b2b: { value: "yes", quote: "", page_url: P }, geo_scope: q("everywhere") }, { early_stage: "early_deal" }),
    fit_reason: null, early_deal_count: 2,
  });
  assert.match(d?.reason ?? "", /B2B not stated; geography not stated$/);
});
