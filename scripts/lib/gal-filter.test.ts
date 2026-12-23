import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  dedupeByUrl,
  groupNearDuplicates,
  matchesFilter,
  mentionsSeed,
  normalizeUrl,
  type GalArticle,
} from "./gal-filter.ts";

const en = (title: string, desc = ""): GalArticle => ({ lang: "en", title, desc });

describe("matchesFilter: must match", () => {
  const cases: [string, GalArticle][] = [
    ["seed round + raises + AI", en("Hesper AI raises $2M seed round to build voice agents")],
    ["pre-seed + funding + LLM", en("Acme secures pre-seed funding for its LLM platform")],
    ["preseed in desc, AI word in desc", en("Karachi startup closes $1.5M round", "The preseed investment backs its machine learning tools.")],
    ["seed funding + artificial intelligence", en("Riyadh firm gets seed funding", "It raised money to apply artificial intelligence to logistics.")],
    ["voice AI + seed + raised", en("Voice AI startup raised $3 million in seed capital")],
    ["voice agent + seed-stage + investment", en("Onefind lands seed-stage investment for voice agent tools")],
  ];
  for (const [name, article] of cases) {
    test(name, () => assert.equal(matchesFilter(article), true));
  }
});

describe("matchesFilter: must not match", () => {
  const cases: [string, GalArticle][] = [
    ["seed oil", en("Seed oil prices climb as AI forecasts cut funding", "Seed oils are under pressure.")],
    ["farming seeds (plural is another word)", en("Farmers plant seeds with AI drones after funding round")],
    ["sports top seed", en("Top seed advances as AI line-calling gets funding round")],
    ["sports No. 1 seed", en("No. 1 seed wins; league raises AI investment")],
    ["seed bank", en("Seed bank secures funding to use AI for cataloguing")],
    ["seeded is another word", en("Seeded players raised funds for AI charity")],
    ["no seed word", en("AI startup raises $10M Series A")],
    ["no AI word", en("Fintech startup raises seed funding")],
    ["no funding word", en("Why AI founders should think about the seed stage")],
    ["Ai as a name, not AI", en("Ai Weiwei raises seed questions in new show", "A funding round of art.")],
    ["not English", { lang: "es", title: "AI startup raises seed round" }],
    ["missing lang", { title: "AI startup raises seed round" }],
  ];
  for (const [name, article] of cases) {
    test(name, () => assert.equal(matchesFilter(article), false));
  }
});

test("mentionsSeed keeps funding seed even when a seed-oil phrase is also present", () => {
  assert.equal(mentionsSeed("Seed oil brand raises seed round"), true);
});

test("normalizeUrl ignores protocol, www, hash, utm params and trailing slash", () => {
  assert.equal(
    normalizeUrl("https://www.example.com/news/acme/?utm_source=x&id=7#top"),
    normalizeUrl("http://example.com/news/acme?id=7"),
  );
  assert.notEqual(normalizeUrl("https://example.com/a?id=1"), normalizeUrl("https://example.com/a?id=2"));
});

test("dedupeByUrl keeps the first of each URL", () => {
  const items = [
    { url: "https://a.com/x", n: 1 },
    { url: "https://a.com/x/?utm_medium=rss", n: 2 },
    { url: "https://a.com/y", n: 3 },
  ];
  assert.deepEqual(dedupeByUrl(items, (i) => i.url).map((i) => i.n), [1, 3]);
});

test("groupNearDuplicates groups nearly identical titles, not different ones", () => {
  const titles = [
    "Acme raises $2M seed round to build AI agents - TechCrunch",
    "Acme raises $2M seed round to build AI agents | Yahoo Finance",
    "Acme Raises $2M Seed Round To Build AI Agents!",
    "Beta raises $2M seed round to build AI agents for banks in Qatar",
    "Gamma secures pre-seed funding for voice AI",
  ];
  const groups = groupNearDuplicates(titles, (t) => t);
  assert.deepEqual(groups.map((g) => g.length), [3, 1, 1]);
});
