// import:early planning with made-up rows only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv } from "../csv.ts";
import { countryCode, investorType, planEarly, splitEarly, splitStartups, type SavedEarly } from "./early.ts";

// Columns in another order than the real file, plus "Fit for us", which must never be read.
const CSV = [
  "\uFEFFWebsite,Investor,Fit for us,Type,Country,Early-stage voice AI startups backed,Latest deal,Startups,Stage (own website),Sector (own website),Geography (own website),Apply link,Page checked,Note",
  'https://www.alpha.example/team,Alpha Fund,Fits,Fund or other investor,USA,3,2026-09,"Speakwell, Echo Labs and 1 more",Seed,Any sector,Global,https://alpha.example/apply,https://alpha.example/faq,',
  "https://alpha.example,Alpha Fund LLC,Fits,Fund or other investor,,,,,,,,,,",
  ",Jane Example,To check,Person (angel),UK,1,2026-01,Talkbox,,,,,,",
  "https://ycombinator.com,Y Combinator,Fits,Accelerator / program,USA,5,2026-13,Talkbox,,,,not a url,,",
  "https://ycombinator.com,Beta Holdings,To check,Company or institution,Narnia,x,,,,,,,,",
  ",,To check,Fund or other investor,USA,1,2026-01,,,,,,,",
].join("\r\n");

test("helpers: types, countries and the startup list", () => {
  assert.equal(investorType("Fund or other investor").type, "vc");
  assert.equal(investorType("Person (angel)").type, "angel");
  assert.equal(investorType("Accelerator / program").type, "other");
  assert.equal(investorType("Company or institution").type, "other");
  assert.deepEqual(["USA", "UK", "UAE", "Saudi Arabia", "Pakistan", "Canada", "Australia", "Qatar", "DE", "Narnia"].map(countryCode), [
    "US", "GB", "AE", "SA", "PK", "CA", "AU", "QA", "DE", null,
  ]);
  assert.deepEqual(splitStartups("A, B, Flai and 63 more"), ["A", "B", "Flai"]);
  assert.deepEqual(splitStartups("A, a, B"), ["A", "B"]);
});

test("planEarly: header by name, repeats merged, Fit for us never imported, warnings", () => {
  const p = planEarly(parseCsv(CSV));
  assert.equal(p.rowsRead, 6);
  assert.equal(p.repeats, 1);
  assert.deepEqual([...p.rejects], [["no investor name", 1]]);
  assert.deepEqual(p.investors.map((i) => [i.name, i.type, i.country, i.website]), [
    ["Alpha Fund", "vc", "US", "https://www.alpha.example/"],
    ["Jane Example", "angel", "GB", null],
    ["Y Combinator", "other", "US", "https://ycombinator.com/"],
    ["Beta Holdings", "other", null, null],
  ]);
  const alpha = p.investors[0];
  assert.deepEqual(alpha.early_startups, ["Speakwell", "Echo Labs"]);
  assert.equal(alpha.early_deal_count, 3);
  assert.equal(alpha.last_early_deal, "2026-09");
  assert.equal(alpha.sector_note, "Any sector");
  assert.equal(alpha.geo_note, "Global");
  assert.equal(alpha.apply_url, "https://alpha.example/apply");
  assert.ok(!JSON.stringify(p.investors).includes("Fits"));
  assert.deepEqual(p.warnings.map((w) => [w.line, w.kind]), [
    [5, "Latest deal is not YYYY-MM or YYYY-MM-DD (saved as null)"],
    [5, "Apply link is not a web address (saved without it)"],
    [6, "Country not recognised (saved as null)"],
    [6, "Website not used (saved without it)"],
    [6, "deal count is not a whole number (saved as null)"],
  ]);
  assert.throws(() => planEarly([["Investor", "Type"]]), /no column "Country"/);
});

const saved = (over: Partial<SavedEarly>): SavedEarly => ({
  id: "x", normalized_name: "x", type: null, country: null, website: null, early_startups: null, early_deal_count: null,
  last_early_deal: null, sector_note: null, geo_note: null, apply_url: null, ...over,
});

test("splitEarly: website host first, then name; fills empty fields only", () => {
  const p = planEarly(parseCsv(CSV));
  const db = [
    saved({ id: "1", normalized_name: "alpha capital", type: "vc", country: "CA", website: "https://alpha.example/", early_deal_count: 9 }),
    saved({ id: "2", normalized_name: "jane example", type: "angel" }),
  ];
  const split = splitEarly(p.investors, db);
  assert.deepEqual([split.matchedByWebsite, split.matchedByName], [1, 1]);
  const alpha = split.updates.find((u) => u.id === "1");
  assert.deepEqual(Object.keys(alpha?.fills ?? {}).sort(), ["apply_url", "early_startups", "geo_note", "last_early_deal", "sector_note"]);
  const jane = split.updates.find((u) => u.id === "2");
  assert.deepEqual(jane?.fills, { country: "GB", early_startups: ["Talkbox"], early_deal_count: 1, last_early_deal: "2026-01" });
  assert.deepEqual(split.inserts.map((r) => [r.name, r.type, r.status, r.check_status]), [
    ["Y Combinator", "other", "unverified", "unchecked"],
    ["Beta Holdings", "other", "unverified", "unchecked"],
  ]);
  assert.equal("fit_status" in split.inserts[0], false); // the database default: unchecked
});

test("running the import twice changes nothing", () => {
  const p = planEarly(parseCsv(CSV));
  const first = splitEarly(p.investors, []);
  const db = first.inserts.map((r, i) => saved({ ...(r as Partial<SavedEarly>), id: String(i), normalized_name: r.normalized_name as string }));
  const second = splitEarly(planEarly(parseCsv(CSV)).investors, db);
  assert.deepEqual([second.inserts.length, second.updates.length, second.unchanged], [0, 0, 4]);
});
