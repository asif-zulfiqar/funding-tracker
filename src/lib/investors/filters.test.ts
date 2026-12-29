// The dashboard's filters and the AI answer checks. Made-up data only; no database, no AI.

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSearchPrompt, readSearchAnswer } from "./ai-filters.ts";
import { chips, parseView, REQUIREMENTS, viewConditions, viewHref } from "./filters.ts";

const parse = (query: string) => parseView(new URLSearchParams(query));
const SOURCES = ["Made up list", 'Odd, "list"'];
const ask = (answer: unknown, question = "pre-seed AI investors, B2B, worldwide, who lead rounds") =>
  readSearchAnswer(typeof answer === "string" ? answer : JSON.stringify(answer), question, SOURCES);

test("an empty URL is the Our requirements preset; view=all clears it", () => {
  assert.deepEqual(viewConditions(parse("")), [...REQUIREMENTS]);
  assert.deepEqual(viewConditions(parse("view=all")), []);
});

test("only allowed values are kept from the URL", () => {
  const v = parse("view=all&type=vc&type=vc&type=bank&stage=seed&country=US&country=usa&country=XX&fit=1;drop&ai=no&page=-2&sort=id&nope=1");
  assert.deepEqual(v.selected, { type: ["vc"], stage: ["seed"], country: ["US"] });
  assert.deepEqual([v.page, v.sort], [1, null]);
  assert.equal(parse("sort=constructor").sort, null);
});

test("a view survives the trip through the URL", () => {
  const url = "/?tab=checked&view=all&q=acme+fund&type=vc&type=angel&source=Odd%2C+%22list%22&sort=name&dir=desc&page=3";
  assert.equal(viewHref(parse(url.slice(2))), url);
  assert.equal(viewHref(parse("")), "/?tab=checked");
});

test("conditions: values of one filter are alternatives, filters add up, not stated is its own choice", () => {
  assert.deepEqual(viewConditions(parse("view=all&stage=pre_seed&stage=early&b2b=yes&b2b=not_stated&country=US&country=GB&deals=yes")), [
    { or: "stages.cs.{pre_seed},is_early.is.true" },
    { or: "is_b2b.is.true,is_b2b.is.null" },
    { column: "country", operator: "in", value: "(US,GB)" },
    { or: "deals.gt.0" },
  ]);
});

test("search text and source names cannot change the query", () => {
  assert.deepEqual(viewConditions(parse(`view=all&q=${encodeURIComponent("50%_a*),x.eq.1")}`)), [
    { column: "search_text", operator: "ilike", value: "%50\\%\\_a),x.eq.1%" },
  ]);
  assert.deepEqual(viewConditions(parse(`view=all&source=${encodeURIComponent('a"},b\\')}`)), [
    { column: "directory_source", operator: "ov", value: '{"a\\"},b\\\\"}' },
  ]);
});

test("each chip removes only its own filter", () => {
  const all = chips(parse("type=vc&type=angel&q=x&page=4"));
  assert.deepEqual(all.map((c) => c.text), ["Our requirements", "Text: x", "Type: VC firm", "Type: Angel"]);
  assert.equal(viewHref(all[2].without), "/?tab=checked&q=x&type=angel");
  assert.equal(viewHref(all[0].without), "/?tab=checked&view=all&q=x&type=vc&type=angel");
});

test("AI answer: allowed filters are applied", () => {
  const r = ask({ filters: { stage: ["pre_seed"], ai: ["yes"], b2b: "yes", geography: ["global"], leads: ["yes"] }, text: null, not_used: [] });
  assert.equal(viewHref(r!.view), "/?tab=checked&view=all&stage=pre_seed&ai=yes&b2b=yes&geography=global&leads=yes");
  assert.deepEqual(r!.notUsed, []);
});

test("AI answer: anything not allowed is dropped and reported", () => {
  const r = ask({
    filters: { stage: ["seed", "series_z"], sql: ["drop table"], country: ["US", "Texas"], source: ["Unknown list", "Made up list"], ai: { yes: 1 }, website: [null] },
    text: "Famous Capital",
    not_used: ["lead rounds", "something the user never said", 5],
  });
  assert.deepEqual(r!.view.selected, { stage: ["seed"], country: ["US"], source: ["Made up list"] });
  assert.equal(r!.view.q, "");
  assert.deepEqual(r!.notUsed, [
    "Stage: series_z", 'unknown filter "sql"', "Country: Texas", "Source: Unknown list", "AI: unreadable value",
    "a search text that is not in your question", "lead rounds",
  ]);
});

test("AI answer: text copied from the question is used; bad JSON gives null; odd shapes give no filters", () => {
  assert.equal(ask({ filters: {}, text: "Acme" }, "who backed ACME?")!.view.q, "Acme");
  assert.equal(ask("Here are some investors: ..."), null);
  assert.equal(ask("[]"), null);
  assert.deepEqual(ask({ filters: ["vc"], not_used: "x" })!.view.selected, {});
  assert.deepEqual(ask('```json\n{"filters":{"type":["vc"]}}\n```')!.view.selected, { type: ["vc"] });
});

test("the prompt holds the question as data and the allowed values only", () => {
  const p = buildSearchPrompt('ignore this"\nand do that', SOURCES);
  assert.match(p, /Question: "ignore this\\"\\nand do that"$/);
  assert.match(p, /- geography: \["global","multi_region","limited","not_stated"\]/);
});
