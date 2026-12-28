// Investor list imports with made-up rows only: formats, cleaning, merging, matching, rerun.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseCsvRows, toCsv } from "../../../shared/lib/csv.ts";
import { readClaims, stagesIn } from "../../../shared/lib/directory/claims.ts";
import { canonical, isContactHeader, linkedinUrl, scrub } from "./clean.ts";
import { countryToCode } from "../../../shared/lib/directory/countries.ts";
import { detectFormat, parseMap } from "./formats.ts";
import { readGeography } from "../../../shared/lib/directory/geography.ts";
import { splitDirectory, updateBatches, type DirSplit, type SavedInvestor } from "./match.ts";
import { fundName, planDirectory, SKIPS, WARNINGS } from "./plan.ts";
import { ALL_EXPORT_HEADER, buildAllExportRows, buildStats, type ReportRow } from "../../../shared/lib/directory/report.ts";
import { saveSplit } from "./store.ts";

const A = [
  "\uFEFFInvestor name:", "VC fund or Angel Syndicate name:", "Investment verticals:", "Check size range:", "Preferred start-up stage:",
  "Do you lead rounds?", "# of cold outreach investments made:", "Geography", "Additional notes for founders:",
];
const B = ["Name", "About", "Website", "Portfolio", "Crunchbase", "Location"];
const C = ["First Name", "Last Name", "Title", "Company Name for Emails", "Industry", "Keywords", "Person Linkedin Url", "Website", "City", "State", "Country"];
const D = [
  "Name", "Type", "Website", "City", "State", "Country", "Stage", "Verticals", "Investments", "LatestFund", "LatestFundYear", "Source", "Proof",
  "AI in list", "B2B/SaaS in list", "Already in our lists",
];
const person = (first: string, last: string, slug: string, country = "United States") =>
  [first, last, "CEO", "Madeup Inc", "internet", "saas,ai", slug && `http://www.linkedin.com/in/${slug}`, "http://madeup.example", "Springfield", "Ohio", country];

const saved = (over: Partial<SavedInvestor> & { id: string; name: string; normalized_name: string }): SavedInvestor => ({
  type: null, country: null, website: null, linkedin_url: null, source_url: null, stages: null, verticals: null, check_size: null,
  leads_rounds: null, cold_investments: null, founder_notes: null, geo_note: null, contact_names: null, directory_source: null, directory_data: null, ...over,
});

/** The database after a run; JSON with sorted keys, as jsonb gives another key order. */
function apply(rows: SavedInvestor[], split: DirSplit): SavedInvestor[] {
  const byId = new Map(rows.map((r) => [r.id, { ...r }]));
  for (const u of split.updates) Object.assign(byId.get(u.id as string) as SavedInvestor, u);
  const all = [...byId.values(), ...split.inserts.map((r) => ({ id: `new-${r.normalized_name}`, ...r }))];
  return all.map((r) => JSON.parse(canonical(r)) as SavedInvestor);
}

test("formats are found from the headers: case, spaces, BOM and a trailing colon do not matter", () => {
  assert.equal(detectFormat(A), "no_warm_intro");
  assert.equal(detectFormat(A.map((h) => ` ${h.toUpperCase()} `)), "no_warm_intro");
  assert.equal(detectFormat(B), "active_pre_seed");
  assert.equal(detectFormat(C), "saas_angels");
  assert.equal(detectFormat(D), "seed_funds");
  assert.equal(detectFormat(["Investor", "Site"]), null);
  assert.throws(() => planDirectory([["Investor", "Site"], ["Acorn", "x"]]), /unknown format/);
});

test("emails and phone numbers go; amounts, names and web addresses stay", () => {
  assert.equal(scrub("Write to jo.doe@fund.example now").text, "Write to [email removed] now");
  assert.equal(scrub("jo (at) fund (dot) example").text, "[email removed]");
  assert.equal(scrub("https://x.example/?m=jo%40fund.example").text, "https://x.example/?m=[email removed]");
  for (const phone of ["+44 20 7946 0958", "(415) 555-0100", "415-555-0100", "0300-1234567", "call: 4155550100", "4155550100"]) {
    assert.ok(!/\d{4}/.test(scrub(phone).text), phone);
  }
  for (const keep of ["250000-1500000", "100 000 USD - 1 000 000 USD", "$250,000 - $1,000,000", "https://www.linkedin.com/in/jo-4155550100", "https://medium.com/@jo", "@jo_fund"]) {
    assert.equal(scrub(keep, "Check size range").text, keep);
  }
  assert.deepEqual(["Email", "Work Email", "E-mail", "phone_number", "MobilePhone", "WhatsApp"].map(isContactHeader), Array(6).fill(true));
  assert.deepEqual(["Company Name for Emails", "Name", "Mobility"].map(isContactHeader), [false, false, false]);
});

test("country names map to codes, never guessed; LinkedIn addresses are tidied", () => {
  assert.deepEqual(
    ["United States", "Hong Kong", "Germany", "Republic of the Union of Myanmar", "UAE", "Türkiye", "Turkey", "GB"].map(countryToCode),
    ["US", "HK", "DE", "MM", "AE", "TR", "TR", "GB"],
  );
  assert.deepEqual(["North America", "Global", "ZZ", "Country", ""].map(countryToCode), [null, null, null, null, null]);
  assert.equal(linkedinUrl("http://www.linkedin.com/in/jo/?trk=1"), "https://www.linkedin.com/in/jo");
  assert.equal(linkedinUrl("https://notlinkedin.com/in/jo"), null);
});

test("geography: global, several, exactly one, or not clear", () => {
  const cases: [string, ReturnType<typeof readGeography>][] = [
    ["Global", "global"], ["Paris based, but invest globally!", "global"], ["geo-agnostic", "global"], ["founders from anywhere can apply", "global"],
    ["US & Canada", "multi_region"], ["Europe, UK", "multi_region"], ["LatAm, India", "multi_region"], ["Africa & Middle East", "multi_region"],
    ["UK only", "limited"], ["Europe", "limited"], ["Texas, California", "limited"], ["New Mexico", "limited"], ["NYC area only", "limited"],
    ["Anywhere in the US", "limited"], ["South Africa", "limited"], ["Kyiv, Ukraine", "limited"],
    ["", null], ["a", null], ["ask us", null], ["SF + SEA", null], ["Open, mostly US", null], ["US, Fooland", null],
  ];
  for (const [text, want] of cases) assert.equal(readGeography(text), want, text);
});

test("stages in text", () => {
  assert.deepEqual(stagesIn("Pre-seed"), ["pre_seed"]);
  assert.deepEqual(stagesIn("Pre-seed/seed to Series A"), ["pre_seed", "seed", "series_a"]);
  assert.deepEqual(stagesIn("Post-seed, pre-series A"), []);
  assert.deepEqual(stagesIn("Idea/first check"), []);
});

test("fund cells that name no fund", () => {
  for (const v of ["", "Angel", "Individual Angel", "individual", "VC Fund", "Individual, Acorn Studio", "[email removed]", "linkedin.com/in/jo", "VC (family office)"]) {
    assert.equal(fundName(v), null, v);
  }
  assert.equal(fundName("Acorn Capital / Individual"), "Acorn Capital");
  assert.equal(fundName("VC Fund: Acorn"), "Acorn");
  assert.equal(fundName("Acorn VC: https://acorn.example/x"), "Acorn VC");
  assert.equal(fundName("Angel Oak Ventures"), "Angel Oak Ventures");
});

test("No Warm Intro: rows of one fund merge, no fund means a person, every row is accounted for", () => {
  const plan = planDirectory([
    A,
    ["", "", "", "", "", "", "", "", ""],
    ["Ana Oak", "Acorn Fund", "AI/ML,B2B,etc.", "$1M", "Pre-seed,Seed", "Yes", "2", "US", "Mail ana@acorn.example"],
    ["Ben Elm", "Acorn Fund", "SaaS", "$2M", "Series A", "", "", "Europe", ""],
    ["Cy Ash", "Angel", "", "", "Idea/first check", "", "", "", ""],
    ["Di Fir", "", "", "", "", "", "", "", ""],
    ["Birch Capital", "VC Fund", "", "", "", "", "", "", ""],
    ["Xx Yy", "Angel", "", "10", "", "", "", "a", "a"],
    ["", "Angel", "", "", "", "", "", "", ""],
  ]);
  assert.deepEqual(plan.investors.map((i) => [i.name, i.type]), [["Acorn Fund", "vc"], ["Cy Ash", "angel"], ["Di Fir", "angel"], ["Birch Capital", "vc"]]);
  const [acorn, cy] = plan.investors;
  assert.deepEqual(acorn.contact_names, ["Ana Oak", "Ben Elm"]);
  assert.deepEqual(acorn.stages, ["pre_seed", "seed", "series_a"]);
  assert.deepEqual(acorn.verticals, ["AI/ML", "B2B", "SaaS"]);
  assert.equal(acorn.check_size, "$1M");
  assert.equal(acorn.founder_notes, "Mail [email removed]");
  assert.equal(acorn.entry.rows.length, 2);
  assert.ok(!JSON.stringify(plan.investors).includes("ana@"));
  const claims = readClaims({ X: acorn.entry });
  assert.deepEqual([claims.early?.value, claims.ai?.value, claims.b2b?.value, claims.geography?.value], ["yes", "yes", "yes", "multi_region"]);
  assert.equal(readClaims({ X: cy.entry }).early?.text, "Idea/first check");
  assert.deepEqual(Object.fromEntries(plan.skips), { [SKIPS.empty]: 1, [SKIPS.test]: 1, [SKIPS.noName]: 1 });
  assert.equal(plan.rowsRead, plan.investors.length + plan.merged + [...plan.skips.values()].reduce((a, b) => a + b, 0));
});

test("Active Pre-Seed: stage from the text; Location is neither country nor geography", () => {
  const { investors: [inv, notion] } = planDirectory([
    B,
    ["Acorn", "Pre-seed fund for B2B, product-led growth", "acorn.example/about", "https://acorn.example/p", "https://www.crunchbase.com/organization/acorn", "Global"],
    ["Birch", "", "https://www.notion.so/Birch-123", "", "", "Europe"],
  ]);
  assert.deepEqual([inv.website, inv.country, inv.geo_note, inv.stages], ["https://acorn.example/", null, null, ["pre_seed"]]);
  const claims = readClaims({ X: inv.entry });
  assert.deepEqual([claims.early?.value, claims.b2b?.value, claims.ai, claims.geography], ["yes", "yes", null, null]);
  assert.equal(notion.website, null);
});

test("SaaS Angels: people; the employer's site and industry stay in directory_data", () => {
  const plan = planDirectory([C, person("Ana", "Oak", "ana-oak"), person("Ana", "Oak", "ana-oak-2"), C, person("Ben", "Elm", "ben", "Country X")]);
  const [ana, ben] = plan.investors;
  assert.deepEqual([ana.type, ana.website, ana.verticals, ana.country, ana.linkedin_url], ["angel", null, null, "US", "https://www.linkedin.com/in/ana-oak"]);
  assert.equal(ana.entry.rows[0].Website, "http://madeup.example");
  assert.equal(ana.entry.rows[0].City, "Springfield");
  assert.deepEqual(readClaims({ X: ana.entry }), { early: null, ai: null, b2b: null, geography: null });
  assert.equal(ben.country, null);
  assert.deepEqual(Object.fromEntries(plan.skips), { [SKIPS.samePersonName]: 1, [SKIPS.header]: 1 });
  assert.equal(plan.warnings.get(WARNINGS.country), 1);
});

test("directory investors: head office is a country, never an investment geography", () => {
  const row = ["Acorn Ventures", "VC / seed fund", "https://acorn.example", "Austin", "TX", "United States", "Seed; Early venture", "SaaS; Machine Learning", "9", "$1M", "2025", "List", "https://list.example/a", "yes", "yes", ""];
  const { investors } = planDirectory([D, row, [...row.slice(0, 1).map(() => "Acorn"), ...row.slice(1)]]);
  assert.equal(investors.length, 1); // same website
  const [inv] = investors;
  assert.deepEqual([inv.type, inv.country, inv.stages, inv.source_url, inv.geo_note], ["vc", "US", ["seed"], "https://list.example/a", null]);
  const claims = readClaims({ X: inv.entry });
  assert.deepEqual([claims.early?.value, claims.ai?.value, claims.b2b?.value, claims.geography], ["yes", "yes", "yes", null]);
});

test("--map imports an unknown format; emails and phones never get in", () => {
  const header = ["Firm, legal name", "Site", "Rounds", "Kind", "Email", "Geography"];
  assert.deepEqual([...parseMap("name=Firm, legal name,website=site", header)], [["name", 0], ["website", 1]]);
  assert.throws(() => parseMap("name=Nope", header), /no column "Nope"/);
  assert.throws(() => parseMap("website=Site", header), /needs name/);
  assert.throws(() => parseMap("name=Kind,geography=Geography", header));
  const plan = planDirectory([header, ["Acorn", "acorn.example", "Seed", "VC", "jo@acorn.example", "Global"], ["Jo Oak", "job.example", "", "Angel", "", ""]], "name=Firm, legal name,website=Site,stage=Rounds,type=Kind");
  const [acorn, jo] = plan.investors;
  assert.deepEqual([acorn.website, acorn.type, acorn.stages, acorn.entry.rows[0].Email], ["https://acorn.example/", "vc", ["seed"], undefined]);
  assert.equal(readClaims({ X: acorn.entry }).geography, null);
  assert.deepEqual([jo.type, jo.website, plan.warnings.get(WARNINGS.personWebsite)], ["angel", null, 1]);
});

test("matching: website, then name; only empty fields are filled; a second run changes nothing", () => {
  const plan = planDirectory([
    D,
    ["Acorn New Name", "VC fund", "https://www.acorn.example", "", "", "United States", "Seed", "SaaS", "", "", "", "L", "", "", "", ""],
    ["Birch Capital LLC", "VC fund", "", "", "", "", "Seed", "", "", "", "", "L", "", "", "", ""],
    ["Cedar", "VC fund", "", "", "", "", "", "", "", "", "", "L", "", "", "", ""],
  ]);
  const db = [
    saved({ id: "1", name: "Acorn", normalized_name: "acorn", type: "vc", country: "GB", website: "https://acorn.example/", stages: ["series_a"], directory_source: ["Old"], directory_data: { Old: { format: "mapped", rows: [], values: {} } } }),
    saved({ id: "2", name: "Birch Capital", normalized_name: "birch capital" }),
  ];
  const first = splitDirectory(plan.investors, db, "Lists");
  assert.deepEqual([first.matchedByWebsite, first.matchedByName, first.inserts.length], [1, 1, 1]);
  const acorn = first.updates.find((u) => u.id === "1") as Record<string, unknown>;
  assert.deepEqual([acorn.name, acorn.country, acorn.stages, acorn.verticals, acorn.directory_source], ["Acorn", undefined, undefined, ["SaaS"], ["Old", "Lists"]]);
  assert.deepEqual(Object.keys(acorn.directory_data as object), ["Old", "Lists"]);
  for (const row of [...first.updates, ...first.inserts] as Record<string, unknown>[]) {
    assert.ok(!("geo_scope" in row) && !("fit_status" in row));
    assert.notEqual(row.check_status, "confirmed");
  }
  const second = splitDirectory(plan.investors, apply(db, first), "Lists");
  assert.deepEqual([second.inserts.length, second.updates.length, second.unchanged], [0, 0, 3]);
});

test("people: same profile or same name match; two different people never merge", () => {
  const people = [
    person("Ana", "Oak", "ana"), person("Ben", "Elm", "ben-2"), person("Cy", "Ash", "cy"), person("Di", "Fir", "di"), person("Eve", "", "eve"), person("Flo", "Yew", "flo"),
  ];
  const plan = planDirectory([C, ...people]);
  const db = [
    saved({ id: "ana", name: "Ana Oakley", normalized_name: "ana oakley", type: "angel", linkedin_url: "http://linkedin.com/in/ana/" }),
    saved({ id: "ben", name: "Ben Elm", normalized_name: "ben elm", type: "angel", linkedin_url: "https://www.linkedin.com/in/ben-1" }),
    saved({ id: "cy", name: "Cy Ash", normalized_name: "cy ash", type: "angel" }),
    saved({ id: "di", name: "Di Fir", normalized_name: "di fir", type: "vc" }),
    saved({ id: "eve", name: "Eve", normalized_name: "eve", type: "angel" }),
  ];
  const split = splitDirectory(plan.investors, db, "Angels");
  assert.deepEqual([split.matchedByLinkedin, split.matchedByName], [1, 1]);
  assert.deepEqual(Object.fromEntries(split.skips), { [SKIPS.samePersonName]: 1, [SKIPS.firmName]: 1, [SKIPS.unsurePerson]: 1 });
  assert.deepEqual(split.inserts.map((r) => [r.name, r.type, r.status, r.check_status]), [["Flo Yew", "angel", "unverified", "unchecked"]]);
  assert.equal(split.updates.find((u) => u.id === "cy")?.linkedin_url, "https://www.linkedin.com/in/cy");
  const second = splitDirectory(plan.investors, apply(db, split), "Angels");
  assert.deepEqual([second.inserts.length, second.updates.length, second.unchanged], [0, 0, 3]);
});

test("a single-word person imported before is the same person on a second run", () => {
  const plan = planDirectory([A, ["Sab", "Angel", "", "", "Seed", "", "", "", ""]]);
  const first = splitDirectory(plan.investors, [], "X");
  const second = splitDirectory(plan.investors, apply([], first), "X");
  assert.deepEqual([first.inserts.length, second.unchanged, second.skips.size], [1, 1, 0]);
});

test("writes are batched, and every row of an update batch has the same columns", async () => {
  const updates = [{ id: "1", name: "a", stages: ["seed"] }, { id: "2", name: "b", country: "US" }, { id: "3", name: "c", stages: ["seed"] }];
  assert.deepEqual(updateBatches(updates, 10).map((b) => b.map((u) => u.id)), [["1", "3"], ["2"]]);
  assert.deepEqual(updateBatches(updates, 1).length, 3);

  const calls: { size: number; onConflict: string }[] = [];
  const db = {
    from: () => ({
      upsert: (rows: unknown[], o: { onConflict: string }) => {
        calls.push({ size: rows.length, onConflict: o.onConflict });
        return { select: async () => ({ data: rows, error: null }) };
      },
    }),
  } as unknown as SupabaseClient;
  const plan = planDirectory([C, ...Array.from({ length: 450 }, (_, i) => person("Ana", `Oak${i}`, `ana-${i}`))]);
  const split = splitDirectory(plan.investors, [], "X");
  assert.deepEqual(await saveSplit(db, { ...split, updates }), { inserted: 450, updated: 3 });
  assert.deepEqual(calls, [
    { size: 200, onConflict: "normalized_name" }, { size: 200, onConflict: "normalized_name" }, { size: 50, onConflict: "normalized_name" },
    { size: 2, onConflict: "id" }, { size: 1, onConflict: "id" },
  ]);
});

test("import:directory --dry-run on an unknown format prints the headers and saves nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "directory-test-"));
  try {
    const file = join(dir, "made-up.csv");
    writeFileSync(file, toCsv([["Firm", "Site"], ["Acorn", "acorn.example"]]));
    const run = (...extra: string[]) =>
      new Promise<{ status: number; stdout: string }>((resolve) => {
        const args = ["scripts/import-directory.ts", "--file", file, "--source", "Made up", ...extra];
        execFile(process.execPath, args, (error, stdout) => resolve({ status: error ? Number(error.code) : 0, stdout }));
      });
    const [dry, real, mapped] = await Promise.all([run("--dry-run"), run(), run("--dry-run", "--map", "name=Firm,website=Site")]);
    assert.equal(dry.status, 0);
    assert.match(dry.stdout, /Firm[\s\S]*Site[\s\S]*0 rows saved/);
    assert.equal(real.status, 1);
    assert.match(mapped.stdout, /Investors: 1 /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parseCsvRows keeps empty rows so they can be counted; blank lines are left out", () => {
  assert.deepEqual(parseCsvRows("a,b\r\n,\r\n\r\n1,2"), [["a", "b"], ["", ""], ["1", "2"]]);
});

test("stats and export:all", () => {
  const [inv] = planDirectory([A, ["Ana Oak", "Acorn Fund", "AI/ML,SaaS", "$1M", "Seed", "", "", "Global", ""]]).investors;
  const row = (over: Partial<ReportRow>): ReportRow => ({
    name: "X", type: "vc", country: null, website: null, linkedin_url: null, contact_url: null, portfolio_url: null, apply_url: null, contact_names: null,
    stages: null, focus: null, verticals: null, check_size: null, leads_rounds: null, cold_investments: null, founder_notes: null, invests_in: null,
    last_investment: null, sector_note: null, geo_scope: null, geo_note: null, ai_focus: "not_stated", b2b: null, early_deal_count: null, early_startups: null,
    last_early_deal: null, voice_ai: "not_checked", voice_startups: null, voice_evidence: null, directory_source: null, directory_data: null, source_url: null,
    status: "unverified", check_status: "unchecked", check_reason: null, fit_status: "unchecked", fit_reason: null, fit_scanned_at: null, fit_scan: null, created_at: "2026-12-26T00:00:00Z", ...over,
  });
  const rows = [
    row({ name: "Acorn Fund", check_size: "$1M", directory_source: ["Made up"], directory_data: { "Made up": inv.entry } }),
    row({ name: "Birch", type: null, country: "US", source_url: "https://adviserinfo.sec.gov/firm/summary/1", check_status: "confirmed", fit_status: "fit" }),
    row({ name: "Cedar" }),
  ];
  const stats = buildStats(rows);
  assert.equal(stats.total, 3);
  assert.deepEqual(Object.fromEntries(stats.have), { website: 0, stage: 1, AI: 1, B2B: 1, geography: 1, "check size": 1 });
  assert.deepEqual(Object.fromEntries(stats.by[1].counts), { "Made up": 1, "SEC record": 1, "Web search or own list": 1 });
  assert.deepEqual(stats.by[2].counts, [["US", 1], ["not known", 2]]);
  const quote = (value: unknown) => ({ value, quote: "made-up sentence", page_url: "https://dogwood.example/" });
  const scanned = row({
    name: "Dogwood", website: "https://dogwood.example/", fit_scanned_at: "2026-12-28T00:00:00Z",
    fit_scan: { site_problem: null, quotes: { stages: quote(["seed"]), ai_focus: quote("yes"), b2b: quote("yes") } },
  });
  const unread = row({ website: "https://elm.example/", fit_scanned_at: "2026-12-28T00:00:00Z", fit_scan: { site_problem: "blocked by robots.txt", quotes: {} } });
  const waiting = row({ website: "https://fir.example/" });
  const scan = Object.fromEntries(buildStats([scanned, unread, waiting, { ...waiting, type: "angel" }]).by[5].counts);
  assert.deepEqual(scan, {
    scanned: 2, "website read": 1, "website not read": 1, "early stage": 1, AI: 1, B2B: 1, "consumer only": 0, geography: 0,
    "early stage, AI and B2B (first for qualify)": 1, "not scanned yet": 1,
  });
  const line = buildAllExportRows([scanned])[1];
  assert.deepEqual(["stages", "AI", "geography"].map((h) => line[ALL_EXPORT_HEADER.indexOf(h)]), ["seed (website text)", "yes (website text)", ""]);
  const out = buildAllExportRows(rows);
  assert.deepEqual(out.slice(1).map((r) => r[0]), ["Birch", "Acorn Fund", "Cedar"]);
  for (const r of out) assert.equal(r.length, ALL_EXPORT_HEADER.length);
  const cell = (r: string[], h: string) => r[ALL_EXPORT_HEADER.indexOf(h)];
  assert.deepEqual([cell(out[1], "check_status"), cell(out[2], "source"), cell(out[2], "geography"), cell(out[2], "AI")], ["confirmed", "Made up", "global (list)", "yes (list)"]);
});
