// The phrase rules of npm run scan:fit, with made-up sentences only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { scanPages, sentencesOf } from "./scan-text.ts";

const URL = "https://acorn.example/";
const scan = (...lines: string[]) => scanPages("Acorn Ventures", [{ url: URL, html: lines.map((l) => `<p>${l}</p>`).join("") }]);
const stages = (...l: string[]) => scan(...l).stages?.value ?? null;
const ai = (...l: string[]) => scan(...l).aiFocus?.value ?? null;
const b2b = (...l: string[]) => scan(...l).b2b?.value ?? null;
const geo = (...l: string[]) => scan(...l).geoScope?.value ?? null;
function each<T>(read: (s: string) => T, expected: T, sentences: string[]) {
  for (const s of sentences) assert.deepEqual(read(s), expected, s);
}

test("sentences: source line breaks are spaces, blocks never join, abbreviations do not end a sentence", () => {
  assert.deepEqual(sentencesOf("<p>We back\n   founders. We invest in the U.S. Market early.</p><li>Seed</li><li>AI</li>"), [
    "We back founders.", "We invest in the U.S. Market early.", "Seed", "AI",
  ]);
});

test("the exact sentence and its page are saved", () => {
  const r = scanPages("Acorn Ventures", [
    { url: URL, html: "<p>Hello there, welcome.</p>" },
    { url: `${URL}thesis`, html: "<p>Good to know. We lead pre‑seed and\nseed rounds in AI startups. Thanks.</p>" },
  ]);
  assert.deepEqual(r.stages, { value: ["pre_seed", "seed"], only: false, quote: "We lead pre‑seed and seed rounds in AI startups.", page_url: `${URL}thesis` });
  assert.equal(r.aiFocus?.page_url, `${URL}thesis`);
});

test("stage: sentences about investing", () => {
  each(stages, ["pre_seed"], ["We write the first cheque at pre-seed.", "We invest in pre-seed and post-seed companies."]);
  each(stages, ["seed"], [
    "We invest at seed.", "Acorn Ventures is a seed-stage venture capital firm.", "Acorn backs founders from seed.", "We focus on the seed stage.",
    "Seed fund for technical founders", "We back founders raising a seed round.", "We invest in seed startups.",
  ]);
  each(stages, ["pre_seed", "seed"], ["We partner with founders at pre-seed and seed.", "Investing in pre-seed &amp; seed startups"]);
  assert.deepEqual(stages("We invest from seed to Series B."), ["seed", "series_b"]);
});

test("stage: seed in other meanings, post-seed, news, questions, others and biographies give nothing", () => {
  each(stages, null, [
    "We invest in seed technology for farmers.", "We fund seed banks and crop research.", "We plant the seed and back founders.", "We back seed companies that help farmers.",
    "We invest in post-seed companies.", "We invest after the seed round.",
    "Birch raised a $3M seed round led by our fund.", "Acorn announces a new seed investment in Birch.",
    "Do you invest at seed?", "We do not invest at pre-seed.", "We don't lead seed rounds.", "Most VC firms invest at seed.",
    "Jane previously led seed investments at Oak Capital.", "He invests in seed-stage startups as an angel.",
    "Acorn led our seed round and the team was great.", "“They invest at seed and move fast,” says a founder.",
    "We help seed-stage startups prepare for fundraising.", "Read our guide to seed funding for founders.",
    "We are a fund-of-funds manager investing at seed.", "We invest in seed-stage venture capital managers.",
    "Seed", "Startups at the seed stage often struggle.", "Our portfolio company Birch is a seed-stage fund manager.",
    "Write to seed@acorn.example and we invest at seed.",
  ]);
});

test("stage: Series A or later", () => {
  const later = (s: string) => { const r = scan(s).stages; return r && [r.value, r.only]; };
  assert.deepEqual(later("We only invest in Series A companies."), [["series_a"], true]);
  assert.deepEqual(later("We invest in Series A and beyond."), [["series_a"], true]);
  assert.deepEqual(later("We lead Series A rounds."), [["series_a"], false]);
  assert.deepEqual(later("We invest in growth equity."), [["growth"], false]);
  assert.equal(later("We invest in the growth of founders."), null);
  assert.equal(later("We invest in pre-Series A companies."), null);
  // Early on one page, "and beyond" on another: early. "Only Series A" on another: unsure.
  assert.deepEqual(stages("We invest at seed.", "We invest in Series A and beyond."), ["seed"]);
  assert.equal(stages("We invest at seed.", "We only invest in Series A companies."), null);
});

test("AI: an investment focus, not a tool, a name or somebody else's product", () => {
  each(ai, "yes", [
    "We back AI founders.", "We invest in fintech, health and artificial intelligence.", "Acorn is a fund for machine learning startups.",
    "We invest in companies using AI to change healthcare.", "An AI-first seed fund", "We focus on AI startups.", "We partner with founders building AI products.",
  ]);
  each(ai, null, [
    "We use AI to find and back great founders.", "We invest using AI.", "Our AI platform helps us invest faster.", "We invest with AI.",
    "Our AI-powered investment process finds founders.", "We invest in AI to improve our operations.", "Our funds use machine learning models.",
    "We don't invest in AI.", "We invest in every sector except AI.", "Birch is an AI startup.", "We back Ai Tanaka, a founder.", "We give back to AI research.",
    "She leads our AI investments.", "Do you invest in AI?", "AI", "We invest in chair and air companies.",
  ]);
});

test("B2B, and consumer only when the site says so", () => {
  each(b2b, "yes", ["We invest in B2B startups.", "We back SaaS founders.", "We invest in enterprise software.", "We invest in B2B and consumer companies."]);
  each(b2b, "consumer_only", ["We invest only in consumer brands.", "We are a consumer-only fund.", "We invest exclusively in direct-to-consumer companies."]);
  each(b2b, null, [
    "We invest in consumer brands.", "Our SaaS platform helps us invest.", "We provide B2B services to funds.", "We do not invest only in consumer brands.", "Birch sells B2B software.",
    "We don't invest in B2B.",
  ]);
  assert.equal(scan("We invest only in consumer brands.", "We back SaaS founders.").b2b, null);
});

test("geography: clear phrases only", () => {
  each(geo, "global", ["We invest globally.", "We back founders worldwide.", "We are a geography-agnostic fund.", "We invest in founders anywhere in the world."]);
  each(geo, "multi_region", ["We invest across Europe and the US.", "We back founders in Canada, the UK and Germany."]);
  each(geo, "limited", [
    "We invest only in Texas.", "We only invest in companies based in Canada.", "We invest exclusively in US-based startups.", "We invest in the UK only.",
    "We do not invest outside Canada.",
  ]);
});

test("geography: offices, markets of the companies, and unclear phrases give nothing", () => {
  each(geo, null, [
    "12 Main Street, New York, US", "Our offices are in London and New York and we invest at seed.", "We invest from London and New York.",
    "Based in Dubai, we invest at seed.", "We invest in the US.", "We invest across Europe.",
    "We invest in startups that sell globally.", "We back founders with global ambitions.", "We back companies expanding to Europe and the US.",
    "We invest in globally competitive startups.", "We are the only seed fund in Texas.", "We only invest at seed, and we love Texas.",
    "We invest not only in Texas.", "We work with clients worldwide.", "Do you invest globally?", "Our funds are backed by investors worldwide.",
    "We invest in the UK at seed only.",
  ]);
  assert.equal(geo("We invest globally.", "We invest only in Texas."), null);
});
