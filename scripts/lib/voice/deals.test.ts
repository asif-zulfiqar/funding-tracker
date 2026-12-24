// import:voice planning: made-up investors, startups and URLs only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv } from "../csv.ts";
import { planDeals, splitDeals, type SavedInvestor } from "./deals.ts";

const CSV = [
  "\uFEFFinvestor,investor_country,investor_website,startup,stage,date,source_url",
  "Alpha Ventures,US,https://www.alpha.example/team,Speakwell,Seed,2026-03,https://news.example/a",
  "Alpha Ventures LLC,,,Echo Labs,Pre-seed,2026-04-15,https://news.example/b",
  "Alpha Ventures,US,https://www.alpha.example/team,Speakwell,Seed,2026-03,https://news.example/a",
  "Beta Capital,,beta.example,Speakwell,Seed,March 2026,https://news.example/a",
  "Y Combinator,US,https://ycombinator.com,Echo Labs,Pre-seed,2026-01,https://news.example/c",
  "Gamma Fund,gb,https://www.linkedin.com/company/gamma,Talkbox,Series A,,https://news.example/d",
  ",US,,Talkbox,Seed,2026-01,https://news.example/d",
  "Delta VC,US,,,Seed,2026-01,https://news.example/d",
  "Delta VC,US,,Talkbox,Seed,2026-01,not a url",
].join("\r\n");

const plan = () => planDeals(parseCsv(CSV));

test("planDeals: BOM, grouping by website host then name, types, nulls, warnings and rejects", () => {
  const p = plan();
  assert.equal(p.rowsRead, 9);
  assert.equal(p.deals, 5); // the repeated Alpha row counts once
  assert.deepEqual(p.investors.map((i) => [i.name, i.type, i.country, i.website]), [
    ["Alpha Ventures", "vc", "US", "https://www.alpha.example/"],
    ["Beta Capital", "vc", null, "https://beta.example/"],
    ["Y Combinator", "other", "US", null],
    ["Gamma Fund", "vc", "GB", null],
  ]);
  const alpha = p.investors[0];
  assert.deepEqual(alpha.startups, ["Speakwell", "Echo Labs"]);
  assert.deepEqual(alpha.deals.map((d) => [d.startup, d.stage, d.date]), [
    ["Speakwell", "Seed", "2026-03"],
    ["Echo Labs", "Pre-seed", "2026-04-15"],
  ]);
  assert.equal(p.investors[1].deals[0].date, null);
  assert.deepEqual([...p.rejects.entries()], [
    ["no investor name", 1],
    ["no startup name", 1],
    ["source_url missing or not a web address", 1],
  ]);
  assert.deepEqual(p.warnings.map((w) => w.line), [5, 6, 7]);
  assert.match(p.warnings[0].message, /date "March 2026"/);
  assert.match(p.warnings[1].message, /ycombinator\.com is a directory/);
  assert.match(p.warnings[2].message, /linkedin\.com/);
  assert.throws(() => planDeals([["investor", "startup"]]), /missing column\(s\): investor_country/);
});

const saved = (over: Partial<SavedInvestor>): SavedInvestor => ({
  id: "x", normalized_name: "x", type: "vc", country: null, website: null, source_url: null,
  voice_ai: "not_checked", voice_startups: null, voice_evidence: null, ...over,
});

test("splitDeals: website host first, then name; fills empty fields only; inserts new ones as unchecked", () => {
  const db: SavedInvestor[] = [
    // Same host as Alpha but another name: the host wins.
    saved({ id: "1", normalized_name: "alpha partners", country: "CA", website: "https://alpha.example/", source_url: "https://kept.example/" }),
    // Same name as Alpha: not used, because the host matched first.
    saved({ id: "2", normalized_name: "alpha ventures" }),
    // Same normalized name as Beta, no website saved: matched by name, website filled.
    saved({ id: "3", normalized_name: "beta capital", type: null, voice_ai: "yes", voice_startups: ["Speakwell"] }),
  ];
  const split = splitDeals(plan().investors, db);
  assert.equal(split.matchedByWebsite, 1);
  assert.equal(split.matchedByName, 1);

  const alpha = split.updates.find((u) => u.id === "1");
  assert.deepEqual(alpha?.fills, {}); // country CA and source_url kept, website already set
  assert.equal(alpha?.voice.voice_ai, "yes");
  assert.deepEqual(alpha?.voice.voice_startups, ["Speakwell", "Echo Labs"]);
  assert.equal((alpha?.voice.voice_evidence as unknown[]).length, 2);

  const beta = split.updates.find((u) => u.id === "3");
  assert.deepEqual(beta?.fills, { type: "vc", website: "https://beta.example/", source_url: "https://news.example/a" });
  assert.equal(beta?.voice.voice_ai, undefined); // already yes
  assert.equal(beta?.voice.voice_startups, undefined); // Speakwell already listed
  assert.equal((beta?.voice.voice_evidence as unknown[]).length, 1);

  assert.equal(split.updates.some((u) => u.id === "2"), false);
  assert.deepEqual(split.inserts.map((r) => [r.name, r.type, r.check_status, r.status, r.voice_ai, r.country]), [
    ["Y Combinator", "other", "unchecked", "unverified", "yes", "US"],
    ["Gamma Fund", "vc", "unchecked", "unverified", "yes", "GB"],
  ]);
  assert.equal(split.inserts[0].website, null);
  assert.equal(split.inserts[0].source_url, "https://news.example/c");
  assert.deepEqual(split.inserts[1].voice_evidence, [
    { kind: "deal", startup: "Talkbox", stage: "Series A", date: null, source_url: "https://news.example/d" },
  ]);
});

test("running the import twice adds nothing: no inserts, no updates, no repeated evidence", () => {
  const p = plan();
  const first = splitDeals(p.investors, []);
  assert.equal(first.inserts.length, 4);
  // What the database holds after the first run.
  const db: SavedInvestor[] = first.inserts.map((r, i) => saved({
    id: String(i), normalized_name: r.normalized_name as string, type: r.type as string, country: r.country as string | null,
    website: r.website as string | null, source_url: r.source_url as string, voice_ai: "yes",
    voice_startups: r.voice_startups as string[], voice_evidence: r.voice_evidence,
  }));
  const second = splitDeals(plan().investors, db);
  assert.equal(second.inserts.length, 0);
  assert.equal(second.updates.length, 0);
  assert.equal(second.unchanged, 4);
});
