import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  dedupeInvestors,
  dedupeResources,
  fillNulls,
  findMergeableRound,
  mergeStartupCandidates,
} from "./dedupe.ts";
import { normalizeName } from "./names.ts";
import type { InvestorCandidate, ResourceCandidate, StartupCandidate } from "./validate.ts";

describe("normalizeName", () => {
  test("same company written differently gives the same key", () => {
    assert.equal(normalizeName("Acme AI, Inc."), "acme ai");
    assert.equal(normalizeName("ACME  ai"), "acme ai");
    assert.equal(normalizeName("Acme AI FZ-LLC"), "acme ai");
    assert.equal(normalizeName("Acme Pvt. Ltd."), "acme");
    assert.equal(normalizeName("Café Labs"), "cafe labs");
    assert.equal(normalizeName("Smith & Co"), "smith and");
  });

  test("keeps different names apart and never empties a name", () => {
    assert.notEqual(normalizeName("Acme AI"), normalizeName("Acme"));
    assert.equal(normalizeName("Limited"), "limited");
  });
});

describe("findMergeableRound", () => {
  const rounds = [
    { stage: "seed", announcedAt: "2026-10-10" },
    { stage: "pre_seed", announcedAt: "2026-12-01" },
    { stage: "seed", announcedAt: null },
  ];

  test("same stage within 60 days is the same round", () => {
    assert.equal(findMergeableRound(rounds, { stage: "seed", announcedAt: "2026-12-09" }), 0); // 60 days
    assert.equal(findMergeableRound(rounds, { stage: "seed", announcedAt: "2026-08-11" }), 0); // 60 days before
  });

  test("more than 60 days apart is a new round", () => {
    assert.equal(findMergeableRound(rounds, { stage: "seed", announcedAt: "2026-12-10" }), -1); // 61 days
  });

  test("a different stage is a new round", () => {
    assert.equal(findMergeableRound([rounds[0]], { stage: "pre_seed", announcedAt: "2026-10-10" }), -1);
  });

  test("a round with no date never matches", () => {
    assert.equal(findMergeableRound([{ stage: "seed", announcedAt: null }], { stage: "seed", announcedAt: "2026-12-01" }), -1);
  });
});

const candidate = (over: Partial<StartupCandidate> = {}): StartupCandidate => ({
  name: "Acme AI",
  normalizedName: "acme ai",
  website: null,
  country: "AE",
  city: null,
  description: null,
  category: "voice_ai",
  stage: "seed",
  amount: null,
  currency: null,
  announcedAt: "2026-12-01",
  investors: [],
  sourceUrl: "https://a.com/1",
  ...over,
});

describe("mergeStartupCandidates", () => {
  test("two reports of one round become one round with both sources", () => {
    const merged = mergeStartupCandidates([
      candidate({ investors: [{ name: "VC One", normalizedName: "vc one", type: "vc" }] }),
      candidate({
        name: "ACME AI Inc",
        sourceUrl: "https://b.com/2",
        announcedAt: "2026-12-03",
        amount: 2000000,
        currency: "USD",
        city: "Dubai",
        investors: [
          { name: "VC One", normalizedName: "vc one", type: "vc" },
          { name: "Angel Two", normalizedName: "angel two", type: "angel" },
        ],
      }),
    ]);
    assert.equal(merged.length, 1);
    assert.deepEqual(merged[0].sourceUrls, ["https://a.com/1", "https://b.com/2"]);
    assert.equal(merged[0].amount, 2000000);
    assert.equal(merged[0].currency, "USD");
    assert.deepEqual(merged[0].investors.map((i) => i.name), ["VC One", "Angel Two"]);
  });

  test("a known amount is never overwritten", () => {
    const merged = mergeStartupCandidates([
      candidate({ amount: 1000000, currency: "USD" }),
      candidate({ amount: 3670000, currency: "AED", sourceUrl: "https://b.com/2" }),
    ]);
    assert.equal(`${merged[0].amount} ${merged[0].currency}`, "1000000 USD");
  });

  test("same source twice is listed once", () => {
    const merged = mergeStartupCandidates([candidate(), candidate()]);
    assert.deepEqual(merged[0].sourceUrls, ["https://a.com/1"]);
  });

  test("pre-seed and seed of one startup stay separate rounds", () => {
    const merged = mergeStartupCandidates([candidate({ stage: "pre_seed" }), candidate({ stage: "seed" })]);
    assert.equal(merged.length, 2);
  });

  test("different startups stay separate", () => {
    const merged = mergeStartupCandidates([candidate(), candidate({ name: "Beta", normalizedName: "beta" })]);
    assert.equal(merged.length, 2);
  });
});

describe("fillNulls", () => {
  test("fills only empty fields", () => {
    assert.deepEqual(
      fillNulls({ a: null, b: "kept", c: [], d: null } as Record<string, unknown>, { a: 1, b: "new", c: ["x"], d: null }),
      { a: 1, c: ["x"] },
    );
  });
});

describe("dedupeInvestors and dedupeResources", () => {
  const investor = (over: Partial<InvestorCandidate> = {}): InvestorCandidate => ({
    name: "Sarmayacar", normalizedName: "sarmayacar", type: "vc", website: null, country: "PK", investsIn: null,
    stages: null, focus: null, sourceUrl: "https://a.com", ...over,
  });

  test("one investor per normalized name, details filled from later copies", () => {
    const out = dedupeInvestors([investor(), investor({ website: "https://sarmayacar.com", sourceUrl: "https://b.com" })]);
    assert.equal(out.length, 1);
    assert.equal(out[0].website, "https://sarmayacar.com");
    assert.equal(out[0].sourceUrl, "https://a.com");
  });

  const resource = (over: Partial<ResourceCandidate> = {}): ResourceCandidate => ({
    type: "credit", name: "AWS Activate", normalizedName: "aws activate", provider: null, country: null,
    url: null, amountText: null, takesEquity: null, description: null, eligibility: null, deadline: null,
    sourceUrl: "https://a.com", ...over,
  });

  test("same type, name and country is one resource; another country or type is not", () => {
    const out = dedupeResources([
      resource(),
      resource({ amountText: "up to $100,000" }),
      resource({ country: "AE" }),
      resource({ type: "grant" }),
    ]);
    assert.equal(out.length, 3);
    assert.equal(out[0].amountText, "up to $100,000");
  });
});
