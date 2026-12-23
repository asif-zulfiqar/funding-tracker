import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildSourceSet } from "./sources.ts";
import { validateInvestor, validateResource, validateStartup, type ValidationContext } from "./validate.ts";

const SOURCE = "https://example.com/news/acme-seed";
const ctx: ValidationContext = {
  sources: buildSourceSet([SOURCE, "https://example.com/vc/list"]),
  lookback: { from: "2026-09-24", to: "2026-12-24" },
  country: "AE",
};

const startup = (over: Record<string, unknown> = {}) => ({
  startup_name: "Acme AI FZ-LLC",
  website: "https://acme.ai",
  country_code: "AE",
  city: "Dubai",
  description: "Voice agents for clinics.",
  stage: "seed",
  amount: 1500000,
  currency: "USD",
  announced_at: "2026-12-01",
  investors: [{ name: "Global Ventures", type: "vc" }, { name: "global ventures" }, { name: "x@y.com" }],
  source_url: SOURCE,
  ...over,
});

describe("validateStartup", () => {
  test("keeps a complete, sourced pre-seed or seed round", () => {
    const r = validateStartup(startup(), ctx, "voice_ai");
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.value.normalizedName, "acme ai");
    assert.equal(r.value.stage, "seed");
    assert.equal(r.value.country, "AE");
    assert.equal(r.value.category, "voice_ai");
    assert.deepEqual(r.value.investors.map((i) => i.name), ["Global Ventures"]);
  });

  test("accepts 'Pre-Seed' as pre_seed", () => {
    const r = validateStartup(startup({ stage: "Pre-Seed" }), ctx, "ai");
    assert.equal(r.ok && r.value.stage, "pre_seed");
  });

  const rejects: [string, Record<string, unknown>, string][] = [
    ["source not in search sources", { source_url: "https://other.com/made-up" }, "source_url not in search sources"],
    ["no source", { source_url: null }, "missing or invalid source_url"],
    ["Series A", { stage: "series_a" }, "stage is not pre-seed or seed"],
    ["unknown stage", { stage: null }, "stage is not pre-seed or seed"],
    ["date before lookback", { announced_at: "2026-09-23" }, "announced_at outside lookback"],
    ["date after today", { announced_at: "2026-12-25" }, "announced_at outside lookback"],
    ["no date", { announced_at: null }, "missing or invalid announced_at"],
    ["month only", { announced_at: "2026-12" }, "missing or invalid announced_at"],
    ["impossible date", { announced_at: "2026-11-31" }, "missing or invalid announced_at"],
    ["no location at all", { country_code: null, city: null }, "no location stated"],
    ["other country", { country_code: "SA" }, "country does not match task"],
    ["no name", { startup_name: "  " }, "missing name"],
  ];
  for (const [name, over, reason] of rejects) {
    test(`rejects: ${name}`, () => {
      assert.deepEqual(validateStartup(startup(over), ctx, "ai"), { ok: false, reason });
    });
  }

  test("keeps the first day of the lookback", () => {
    assert.equal(validateStartup(startup({ announced_at: "2026-09-24" }), ctx, "ai").ok, true);
  });

  test("city without country (ambiguous city) is kept with country null", () => {
    const r = validateStartup(startup({ country_code: null, city: "Hyderabad" }), ctx, "ai");
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.value.country, null);
    assert.equal(r.value.city, "Hyderabad");
    assert.ok(r.warnings.some((w) => w.includes("country unknown")));
  });

  test("country taken from a stated city is accepted when it matches the task", () => {
    const r = validateStartup(startup({ country_code: "ae", city: "Abu Dhabi" }), ctx, "ai");
    assert.equal(r.ok && r.value.country, "AE");
  });

  test("never keeps an amount without its currency", () => {
    const r = validateStartup(startup({ currency: null }), ctx, "ai");
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.value.amount, null);
    assert.equal(r.value.currency, null);
    assert.equal(r.warnings.length, 1);
  });

  test("keeps the original currency and does not convert", () => {
    const r = validateStartup(startup({ amount: 5500000, currency: "aed" }), ctx, "ai");
    assert.equal(r.ok && `${r.value.amount} ${r.value.currency}`, "5500000 AED");
  });

  test("a non-numeric amount becomes null instead of being parsed", () => {
    const r = validateStartup(startup({ amount: "$1.5M" }), ctx, "ai");
    assert.equal(r.ok && r.value.amount, null);
  });

  test("unknown optional values become null", () => {
    const r = validateStartup(startup({ city: "unknown", website: "not a url", description: "" }), ctx, "ai");
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.value.city, null);
    assert.equal(r.value.website, null);
    assert.equal(r.value.description, null);
  });
});

describe("validateInvestor", () => {
  const angel = (over: Record<string, unknown> = {}) => ({
    name: "Sara Khan",
    website: "https://sarakhan.example",
    country_code: "ae",
    stages: ["Pre-seed", "Seed", "Series A", "IPO"],
    focus: ["AI", "Fintech", "AI"],
    source_url: "https://example.com/vc/list",
    ...over,
  });

  test("keeps public professional details and normalizes stages", () => {
    const r = validateInvestor(angel(), ctx, "angel");
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.deepEqual(r.value.stages, ["pre_seed", "seed", "series_a"]);
    assert.deepEqual(r.value.focus, ["AI", "Fintech"]);
    assert.equal(r.value.country, "AE");
    assert.equal(r.value.type, "angel");
  });

  test("removes email addresses and phone numbers", () => {
    const r = validateInvestor(angel({ focus: ["AI", "sara@example.com", "+971 50 123 4567"] }), ctx, "angel");
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.deepEqual(r.value.focus, ["AI"]);
    assert.ok(r.warnings.includes("contact details removed"));
  });

  test("drops a mailto website", () => {
    const r = validateInvestor(angel({ website: "mailto:sara@example.com" }), ctx, "angel");
    assert.equal(r.ok && r.value.website, null);
  });

  test("rejects an investor whose source was not in the search", () => {
    assert.deepEqual(validateInvestor(angel({ source_url: "https://nope.com" }), ctx, "vc"), {
      ok: false,
      reason: "source_url not in search sources",
    });
  });
});

describe("validateResource", () => {
  const credit = (over: Record<string, unknown> = {}) => ({
    type: "credit",
    name: "AWS Activate",
    provider: "Amazon Web Services",
    country_code: null,
    url: "https://aws.amazon.com/activate/",
    amount_text: "up to $100,000 in credits",
    takes_equity: false,
    description: null,
    eligibility: "Startups with a funded seed round",
    deadline: "rolling",
    source_url: SOURCE,
    ...over,
  });
  const global: ValidationContext = { ...ctx, country: null };

  test("keeps a global resource with its amount as stated", () => {
    const r = validateResource(credit(), global, ["credit"]);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.value.country, null);
    assert.equal(r.value.amountText, "up to $100,000 in credits");
    assert.equal(r.value.takesEquity, false);
  });

  test("takes_equity stays null unless it is a real boolean", () => {
    const r = validateResource(credit({ takes_equity: "no" }), global, ["credit"]);
    assert.equal(r.ok && r.value.takesEquity, null);
  });

  test("uses the task's type when the model leaves it out and only one is allowed", () => {
    const r = validateResource(credit({ type: null }), global, ["credit"]);
    assert.equal(r.ok && r.value.type, "credit");
  });

  test("rejects a type the task does not allow", () => {
    assert.equal(validateResource(credit({ type: "grant" }), global, ["credit"]).ok, false);
    assert.equal(validateResource(credit({ type: null }), global, ["accelerator", "incubator"]).ok, false);
  });

  test("rejects a country outside the 8 in scope, or another country than the task's", () => {
    assert.deepEqual(validateResource(credit({ country_code: "IN" }), global, ["credit"]), {
      ok: false,
      reason: "country out of scope",
    });
    assert.deepEqual(validateResource(credit({ country_code: "SA" }), ctx, ["credit"]), {
      ok: false,
      reason: "country does not match task",
    });
  });
});
