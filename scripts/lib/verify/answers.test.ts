import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswers, decide, nameOnPages, type CheckedAnswers } from "./answers.ts";
import { checkQuote } from "./quotes.ts";

const HOME = "https://fund.example/";
const ABOUT = "https://fund.example/about";
const pages = [
  { url: HOME, text: "Acme Ventures\nWe invest in pre-seed and seed startups building AI in Pakistan and the UAE." },
  { url: ABOUT, text: "About Acme Ventures\nOur office: 12 Main Boulevard, Lahore, Pakistan.\nRecent: we led the seed round of Voxa (Nov 2026)." },
];

test("quote checking: the quote must exist on the page it names", () => {
  assert.deepEqual(checkQuote("We invest in pre-seed and seed startups", HOME, pages), { ok: true, pageUrl: HOME });
  // Case, curly quotes and spacing do not matter.
  assert.equal(checkQuote("we  INVEST in pre‑seed and seed", "https://fund.example", pages).ok, true);
  assert.equal(checkQuote("We invest in series B companies", HOME, pages).ok, false);
  // Exists, but on another page than the one named.
  const elsewhere = checkQuote("12 Main Boulevard, Lahore", HOME, pages);
  assert.deepEqual(elsewhere, { ok: false, reason: "quote not found on that page" });
  assert.match((checkQuote("We invest in pre-seed", "https://other.example/", pages) as { reason: string }).reason, /not a page we fetched/);
  assert.equal(checkQuote("seed", HOME, pages).ok, false); // too short
  assert.equal(checkQuote(null, HOME, pages).ok, false);
});

test("checkAnswers keeps only answers whose quotes exist and support the value", () => {
  const checked = checkAnswers(
    {
      is_this_firm: { value: true, quote: "About Acme Ventures", page_url: ABOUT },
      invests_in_startups: { value: true, quote: "We invest in pre-seed and seed startups", page_url: HOME },
      base_country: { value: "PK", quote: "12 Main Boulevard, Lahore, Pakistan", page_url: ABOUT },
      invests_in: { value: ["PK", "AE", "SA"], quote: "building AI in Pakistan and the UAE", page_url: HOME },
      stages: { value: ["pre_seed", "seed", "series_a"], quote: "We invest in pre-seed and seed startups", page_url: HOME },
      focus: { value: ["ai", "fintech"], quote: "startups building AI in Pakistan", page_url: HOME },
      latest_investment: { value: "Voxa (Nov 2026)", quote: "we led the seed round of Voxa (Nov 2026)", page_url: ABOUT },
    },
    pages,
  );
  assert.equal(checked.isThisFirm?.value, true);
  assert.equal(checked.investsInStartups?.value, true);
  assert.equal(checked.baseCountry?.value, "PK");
  assert.deepEqual(checked.investsIn?.value, ["PK", "AE"]); // SA is not in the quote
  assert.deepEqual(checked.stages?.value, ["pre_seed", "seed"]); // series_a is not in the quote
  assert.deepEqual(checked.focus?.value, ["ai"]);
  assert.equal(checked.latestInvestment?.value, "Voxa (Nov 2026)");
  assert.deepEqual(checked.dropped, []);
});

test("checkAnswers drops made-up quotes and values the quote does not show", () => {
  const checked = checkAnswers(
    {
      invests_in_startups: { value: true, quote: "We back the boldest founders worldwide", page_url: HOME },
      base_country: { value: "AE", quote: "12 Main Boulevard, Lahore, Pakistan", page_url: ABOUT },
      stages: { value: ["seed"], quote: "We invest in pre-seed and", page_url: HOME },
      latest_investment: { value: null, quote: null, page_url: null },
    },
    pages,
  );
  assert.equal(checked.investsInStartups, null);
  assert.equal(checked.baseCountry, null);
  assert.equal(checked.stages, null);
  assert.deepEqual(checked.dropped.map((d) => d.field), ["invests_in_startups", "base_country", "stages"]);
  assert.match(checked.dropped[0].reason, /quote not found/);
  assert.match(checked.dropped[1].reason, /does not name AE/);
  assert.equal(checkAnswers("not an object", pages).dropped.length, 0);
});

test("name match: on a fetched page, ignoring case, punctuation, legal words and a part in brackets", () => {
  assert.equal(nameOnPages("Acme Ventures Ltd.", pages), true);
  assert.equal(nameOnPages("ACME VENTURES (Fund I)", pages), true);
  assert.equal(nameOnPages("Acme Capital", pages), false);
  assert.equal(nameOnPages("Acme Vent", pages), false); // whole words only
});

const good = (): CheckedAnswers => ({
  isThisFirm: { value: true, quote: "About Acme Ventures", page_url: ABOUT },
  investsInStartups: { value: true, quote: "We invest in pre-seed and seed startups", page_url: HOME },
  baseCountry: { value: "PK", quote: "Lahore, Pakistan", page_url: ABOUT },
  investsIn: { value: ["PK", "AE"], quote: "in Pakistan and the UAE", page_url: HOME },
  stages: null, focus: null, latestInvestment: null, dropped: [],
});

test("the four rules: confirmed only when all pass", () => {
  const d = decide({ siteProblem: null, nameOnSite: true, answers: good(), recordCountry: "PK" });
  assert.equal(d.status, "confirmed");
  assert.deepEqual(d.checks, { site_opens: true, name_matches: true, invests_in_startups: true, country_shown: true });
  // Listed under a country it invests in, though based elsewhere: still confirmed.
  assert.equal(decide({ siteProblem: null, nameOnSite: true, answers: good(), recordCountry: "AE" }).status, "confirmed");
});

test("the four rules: each failure gives needs_review with a clear reason", () => {
  const site = decide({ siteProblem: "site did not open (HTTP 404)", nameOnSite: true, answers: good(), recordCountry: "PK" });
  assert.deepEqual([site.status, site.reason], ["needs_review", "site did not open (HTTP 404)"]);

  const name = decide({ siteProblem: null, nameOnSite: false, answers: good(), recordCountry: "PK" });
  assert.deepEqual([name.status, name.reason], ["needs_review", "name not found on the site"]);

  const other = decide({ siteProblem: null, nameOnSite: true, answers: { ...good(), isThisFirm: { ...good().isThisFirm!, value: false } }, recordCountry: "PK" });
  assert.equal(other.reason, "the site is about a different organization");

  const invests = decide({ siteProblem: null, nameOnSite: true, answers: { ...good(), investsInStartups: null }, recordCountry: "PK" });
  assert.equal(invests.reason, "no quote shows it invests in startups");

  const country = decide({ siteProblem: null, nameOnSite: true, answers: { ...good(), baseCountry: null }, recordCountry: "PK" });
  assert.deepEqual([country.status, country.reason, country.checks.country_shown], ["needs_review", "country not stated", false]);

  const mismatch = decide({ siteProblem: null, nameOnSite: true, answers: good(), recordCountry: "QA" });
  assert.match(mismatch.reason, /country mismatch: the site says based in PK, listed under QA/);

  const two = decide({ siteProblem: null, nameOnSite: true, answers: { ...good(), investsInStartups: null, baseCountry: null }, recordCountry: null });
  assert.equal(two.reason, "no quote shows it invests in startups; country not stated");
});
