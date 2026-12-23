import assert from "node:assert/strict";
import { test } from "node:test";
import { buildExportRows, confirmedBy, EXPORT_HEADER, matchesCountries, planImport, type ExistingFirm, type VcFirmRow } from "./vc-firms.ts";

const none = new Map<string, ExistingFirm>();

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
  const plan = planImport(rows, new Map([["global ventures", { id: "g1", website: "https://global.example/" }]]));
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
    none,
  );
  assert.deepEqual(plan.invalid.map((i) => i.line), [2, 3, 4]);
  assert.deepEqual(plan.toInsert.map((r) => r.name), ["Raed Ventures"]);
});

test("import needs the header line", () => {
  assert.throws(() => planImport([["firm", "country"]], none), /missing column\(s\): name, source_url/);
  assert.throws(() => planImport([], none), /empty/);
});

test("import: optional website column, checked with websiteRejection; rejected ones warn and are left out", () => {
  const plan = planImport(
    [
      ["name", "country", "source_url", "website"],
      ["Fund One", "PK", "", "WWW.FundOne.example/about"],
      ["Fund Two", "AE", "", "https://www.linkedin.com/company/fund-two"],
      ["Fund Three", "SA", "", "partner@fundthree.example"],
      ["Fund Four", "QA", "", ""],
    ],
    none,
  );
  assert.deepEqual(plan.toInsert.map((r) => [r.name, r.website]), [
    ["Fund One", "https://www.fundone.example/"],
    ["Fund Two", null],
    ["Fund Three", null],
    ["Fund Four", null],
  ]);
  assert.deepEqual(plan.warnings.map((w) => w.line), [3, 4]);
  assert.match(plan.warnings[0].message, /not used: linkedin\.com is a directory, news or social site.*; saved without it$/);
  // The old three-column file still works.
  assert.equal(planImport([["name", "country", "source_url"], ["Fund Five", "PK", ""]], none).toInsert[0].website, null);
});

test("import: a saved firm with no website gets one; a saved website is never overwritten", () => {
  const existing = new Map<string, ExistingFirm>([
    ["alpha", { id: "a", website: null }],
    ["beta", { id: "b", website: "https://beta-old.example/" }],
  ]);
  const plan = planImport(
    [
      ["name", "country", "source_url", "website"],
      ["Alpha", "PK", "", "alpha.example"],
      ["Alpha Ltd", "PK", "", "alpha-two.example"], // same firm again: first website wins
      ["Beta", "AE", "", "beta-new.example"],
      ["Gamma", "SA", "", ""],
      ["Gamma", "SA", "", "gamma.example"], // repeat in the file brings the website
    ],
    existing,
  );
  assert.deepEqual(plan.websiteFills, [{ id: "a", name: "Alpha", website: "https://alpha.example/" }]);
  assert.deepEqual(plan.duplicatesInDatabase.map((r) => r.name), ["Alpha", "Alpha Ltd", "Beta"]);
  assert.deepEqual(plan.toInsert.map((r) => [r.name, r.website]), [["Gamma", "https://gamma.example/"]]);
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
  assert.equal(beta[9], "confirmed");
  assert.equal(beta[10], "Firm website");
  assert.equal(beta[12], "https://beta.example/about");
  assert.equal(beta[13], "2026-12-24");
  assert.equal(rows[3][10], "");
  assert.equal(rows[3][11], "country not stated");
});

test("confirmed by: SEC record or firm website, empty when not confirmed", () => {
  assert.equal(confirmedBy({ check_status: "confirmed", check_evidence: { kind: "sec_adv", evidence_url: "https://x" } }), "SEC record");
  assert.equal(confirmedBy({ check_status: "confirmed", check_evidence: { checks: {} } }), "Firm website");
  assert.equal(confirmedBy({ check_status: "needs_review", check_evidence: { kind: "sec_adv" } }), "");
  assert.equal(confirmedBy({ check_status: "unchecked", check_evidence: null }), "");
});
