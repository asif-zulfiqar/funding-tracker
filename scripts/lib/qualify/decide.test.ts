// Every fit rule, with made-up quotes. Code decides; "not stated" is never yes.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { InvestorStage } from "../../../shared/constants.ts";
import type { CheckedFit } from "./answers.ts";
import { decideFit } from "./decide.ts";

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
  dropped: [],
  ...over,
});

const decide = (answers: CheckedFit | null, earlyDealCount = 0, siteProblem: string | null = null) =>
  decideFit({ answers, earlyDealCount, siteProblem });

test("fit: no not-fit quote, early stage shown, AI yes, B2B yes, global or multi-region", () => {
  const d = decide(good());
  assert.equal(d.status, "fit");
  assert.equal(d.reason, "fit: pre-seed/seed on its website; AI; B2B; global");
  const multi = decide(good({ geoScope: q("multi_region" as const, "Europe and North America") }));
  assert.equal(multi.status, "fit");
  assert.match(multi.reason, /several regions$/);
});

test("fit: pre-seed/seed may come from an early deal instead of a quote", () => {
  const d = decide(good({ stages: null }), 2);
  assert.equal(d.status, "fit");
  assert.equal(d.checks?.early_stage, "early_deal");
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
  assert.equal(d.checks?.early_stage, "later_only");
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

test("review: each missing point is named; not stated is never treated as yes", () => {
  const d = decide(good({ stages: null, aiFocus: null, b2b: null, geoScope: null }), 0);
  assert.equal(d.status, "review");
  assert.equal(
    d.reason,
    "missing: pre-seed or seed not shown (no quote, no early deal); AI focus not stated; B2B not stated; geography not stated (global or several regions)",
  );
  assert.deepEqual(d.checks, { early_stage: "not_shown", ai_focus: false, b2b: "not_stated", geo_scope: "not_stated" });
  assert.equal(decide(good({ aiFocus: null })).reason, "missing: AI focus not stated");
  assert.equal(decide(good({ b2b: null })).reason, "missing: B2B not stated");
  assert.equal(decide(good({ geoScope: null })).reason, "missing: geography not stated (global or several regions)");
});

test("review: a site that could not be read", () => {
  const d = decide(null, 5, "terms forbid automated access");
  assert.deepEqual([d.status, d.reason, d.checks], ["review", "website could not be read: terms forbid automated access", null]);
});
