import assert from "node:assert/strict";
import { test } from "node:test";
import { buildExportRows, EXPORT_HEADER, matchesCountries, planImport, type VcFirmRow } from "./vc-firms.ts";

const header = ["name", "country", "source_url"];

test("import skips firms already in the database and repeats in the file", () => {
  const rows = [
    header,
    ["Sarmayacar", "PK", "https://news.example/a"],
    ["Indus Valley Capital", "pk", ""],
    ["Sarmayacar Ltd.", "PK", "https://news.example/b"], // same normalized name as line 2
    ["Global Ventures", "AE", "https://news.example/c"], // already saved
    ["BECO Capital", "AE", "not a url"],
  ];
  const plan = planImport(rows, new Set(["global ventures"]));
  assert.deepEqual(plan.toInsert.map((r) => [r.name, r.country, r.sourceUrl]), [
    ["Sarmayacar", "PK", "https://news.example/a"],
    ["Indus Valley Capital", "PK", null],
    ["BECO Capital", "AE", null],
  ]);
  assert.deepEqual(plan.duplicatesInFile.map((r) => r.line), [4]);
  assert.deepEqual(plan.duplicatesInDatabase.map((r) => r.name), ["Global Ventures"]);
  assert.deepEqual(plan.warnings.map((w) => w.line), [6]);
  assert.deepEqual(plan.invalid, []);
});

test("import reports invalid rows and accepts columns in any order", () => {
  const plan = planImport(
    [["country", "source_url", "name"], ["PK", "", ""], ["Pakistan", "", "Fund A"], ["SA", "", "!!!"], ["SA", "", "Raed Ventures"]],
    new Set(),
  );
  assert.deepEqual(plan.invalid.map((i) => i.line), [2, 3, 4]);
  assert.deepEqual(plan.toInsert.map((r) => r.name), ["Raed Ventures"]);
});

test("import needs the header line", () => {
  assert.throws(() => planImport([["firm", "country"]], new Set()), /missing column\(s\): name, source_url/);
  assert.throws(() => planImport([], new Set()), /empty/);
});

test("--countries matches the base country or a country the firm invests in", () => {
  assert.equal(matchesCountries({ country: "PK", invests_in: null }, ["PK"]), true);
  assert.equal(matchesCountries({ country: "US", invests_in: ["SA", "AE"] }, ["SA"]), true);
  assert.equal(matchesCountries({ country: "US", invests_in: ["GB"] }, ["PK", "AE"]), false);
  assert.equal(matchesCountries({ country: null, invests_in: null }, ["PK"]), false);
  assert.equal(matchesCountries({ country: null, invests_in: null }, null), true);
});

test("export puts confirmed firms first and fills the evidence URL and date", () => {
  const base: VcFirmRow = {
    name: "", country: null, invests_in: null, stages: null, focus: null, website: null, linkedin_url: null,
    contact_url: null, last_investment: null, check_status: "unchecked", check_reason: null,
    check_evidence: null, checked_at: null,
  };
  const rows = buildExportRows([
    { ...base, name: "Zed Unchecked", country: "PK" },
    { ...base, name: "Review Fund", country: "AE", check_status: "needs_review", check_reason: "country not stated" },
    {
      ...base, name: "Beta Fund", country: "AE", check_status: "confirmed", invests_in: ["AE", "SA"],
      stages: ["pre_seed", "seed"], website: "https://beta.example", check_evidence: { evidence_url: "https://beta.example/about" },
      checked_at: "2026-12-24T08:00:00Z",
    },
    { ...base, name: "Alpha Fund", country: "PK", check_status: "confirmed" },
  ]);
  assert.deepEqual(rows[0], EXPORT_HEADER);
  assert.deepEqual(rows.slice(1).map((r) => r[0]), ["Alpha Fund", "Beta Fund", "Review Fund", "Zed Unchecked"]);
  const beta = rows[2];
  assert.equal(beta[2], "AE; SA");
  assert.equal(beta[3], "pre_seed; seed");
  assert.equal(beta[11], "https://beta.example/about");
  assert.equal(beta[12], "2026-12-24");
  assert.equal(rows[3][10], "country not stated");
});
