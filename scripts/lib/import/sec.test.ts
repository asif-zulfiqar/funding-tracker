// Made-up rows only: no real SEC data in the repo.

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv } from "../../../shared/lib/csv.ts";
import { hostOf } from "../../../shared/lib/verify/website.ts";
import {
  findSecColumns,
  monthsEarlier,
  parseSecDate,
  planSecImport,
  REJECT_REASONS,
  SEC_CHECK_REASON,
  SEC_ENCODING,
  secInsertRow,
  splitForSave,
  type ExistingInvestor,
} from "./sec.ts";

// Columns in a different order than the real file, with extra columns we must never read.
const HEADER = [
  "Main Office Telephone Number", "Website Address", "SEC#", "Main Office Street Address 1",
  "Primary Business Name", "2B(1)", "Organization CRD#", "Main Office Country", "Latest ADV Filing Date",
  "Chief Compliance Officer Name",
];

function row(o: { name: string; country: string; site: string; date: string; vc?: string; crd?: string; sec?: string }): string[] {
  return ["+1 555 0100", o.site, o.sec ?? "802-1", "1 Made Up Street", o.name, o.vc ?? "Y", o.crd ?? "1001", o.country, o.date, "Jane Example"];
}

const rows = [
  HEADER,
  row({ name: "Alpha Ventures LLC", country: "United States", site: "HTTPS://WWW.ALPHA.EXAMPLE/team", date: "11/30/2026", crd: "1", sec: "802-11" }),
  row({ name: "Beta Capital", country: "United Kingdom", site: "beta.example, @betacap", date: "03/31/2026", crd: "2" }),
  row({ name: "Gamma Partners", country: "United Arab Emirates", site: "https://x.com/gamma; https://gamma.example", date: "12/01/2025", crd: "3" }),
  row({ name: "Old Fund", country: "United States", site: "old.example", date: "11/29/2025", crd: "4" }), // 1 day too old
  row({ name: "Edge Fund", country: "Canada", site: "edge.example", date: "11/30/2025", crd: "5" }), // exactly 12 months: kept
  row({ name: "Hedge Fund", country: "United States", site: "hedge.example", date: "05/01/2026", vc: "N", crd: "6" }),
  row({ name: "Island Fund", country: "Cayman Islands", site: "island.example", date: "05/01/2026", crd: "7" }),
  row({ name: "Blank Country", country: "", site: "blank.example", date: "05/01/2026", crd: "8" }),
  row({ name: "Social Only", country: "United States", site: "https://www.linkedin.com/company/social-only", date: "05/01/2026", crd: "9" }),
  row({ name: "Email Only", country: "United States", site: "partner@emailonly.example", date: "05/01/2026", crd: "10" }),
  row({ name: "No Site", country: "Australia", site: "", date: "05/01/2026", crd: "11" }),
  row({ name: "Alpha Ventures II", country: "United States", site: "http://alpha.example", date: "06/01/2026", crd: "12" }), // same host, older
  row({ name: "BETA CAPITAL, LLC", country: "United States", site: "beta-two.example", date: "01/15/2026", crd: "13" }), // same name, older
  row({ name: "Bad Date", country: "United States", site: "baddate.example", date: "2026-05-01", crd: "14" }),
];

test("columns are found by header name; a missing column stops with a clear error", () => {
  const col = findSecColumns(HEADER);
  assert.equal(col.website, 1);
  assert.equal(col.name, 4);
  assert.throws(() => findSecColumns(HEADER.filter((h) => h !== "2B(1)")), /no column "2B\(1\)"/);
  assert.throws(() => planSecImport([["Primary Business Name"]]), /no column "Main Office Country", "Website Address"/);
});

test("dates: MM/DD/YYYY only, and the 12-month window", () => {
  assert.equal(parseSecDate("03/31/2026"), "2026-03-31");
  assert.equal(parseSecDate("3/1/2026"), "2026-03-01");
  assert.equal(parseSecDate("02/30/2026"), null);
  assert.equal(parseSecDate("2026-03-31"), null);
  assert.equal(monthsEarlier("2026-11-30", 12), "2025-11-30");
  assert.equal(monthsEarlier("2028-02-29", 12), "2027-02-28");
});

test("planSecImport keeps VC-only advisers in our countries, recent, with their own website", () => {
  const plan = planSecImport(rows);
  assert.equal(plan.rowsRead, 14);
  assert.equal(plan.newestFilingDate, "2026-11-30");
  assert.equal(plan.cutoffDate, "2025-11-30");
  assert.deepEqual(
    plan.firms.map((f) => [f.name, f.country, f.website, f.filingDate]),
    [
      ["Alpha Ventures LLC", "US", "https://www.alpha.example/", "2026-11-30"],
      ["Beta Capital", "GB", "https://beta.example/", "2026-03-31"],
      ["Gamma Partners", "AE", "https://gamma.example/", "2025-12-01"],
      ["Edge Fund", "CA", "https://edge.example/", "2025-11-30"],
    ],
  );
  assert.equal(plan.firms[0].sourceUrl, "https://adviserinfo.sec.gov/firm/summary/1");
  assert.equal(plan.firms[0].secNumber, "802-11");
  const r = (k: keyof typeof REJECT_REASONS) => plan.rejects.get(REJECT_REASONS[k]) ?? 0;
  assert.equal(r("notVentureOnly"), 1);
  assert.equal(r("otherCountry"), 1);
  assert.equal(r("noCountry"), 1);
  assert.equal(r("oldFiling"), 1);
  assert.equal(r("onlySocial"), 2);
  assert.equal(r("noWebsite"), 1);
  assert.equal(r("duplicateWebsite"), 1);
  assert.equal(r("duplicateName"), 1);
  assert.equal(r("badDate"), 1);
});

test("windows-1252 text decodes correctly", () => {
  const bytes = Uint8Array.from([...Buffer.from("Primary Business Name\r\nCaf"), 0xe9, ...Buffer.from(" Ventures\r\n")]);
  assert.deepEqual(parseCsv(new TextDecoder(SEC_ENCODING).decode(bytes))[1], ["Café Ventures"]);
});

test("saved rows: confirmed by the SEC record, unverified, no phone, address or person", () => {
  const firm = planSecImport(rows).firms[0];
  const saved = secInsertRow(firm, "2026-12-24T10:00:00.000Z");
  assert.deepEqual(saved, {
    name: "Alpha Ventures LLC",
    normalized_name: "alpha ventures",
    type: "vc",
    country: "US",
    website: "https://www.alpha.example/",
    source_url: "https://adviserinfo.sec.gov/firm/summary/1",
    status: "unverified",
    check_status: "confirmed",
    check_reason: SEC_CHECK_REASON,
    check_evidence: {
      kind: "sec_adv", source: "SEC Form ADV, Exempt Reporting Advisers file", sec_number: "802-11", crd: "1",
      filing_date: "2026-11-30", evidence_url: "https://adviserinfo.sec.gov/firm/summary/1",
    },
    checked_at: "2026-12-24T10:00:00.000Z",
  });
  const text = JSON.stringify(saved);
  assert.ok(!/555|Made Up Street|Jane/.test(text));
});

test("existing firms: only empty fields filled, confirmed only if not already; running twice changes nothing", () => {
  const firms = planSecImport(rows).firms;
  const now = "2026-12-24T10:00:00.000Z";
  const existing: ExistingInvestor[] = [
    // Same name, website verified earlier: keep its website and its own confirmation.
    { id: "a", normalized_name: "alpha ventures", type: "vc", country: "US", website: "https://alpha-own.example/", source_url: "https://news.example/a", check_status: "confirmed" },
    // Same website host, different name, needs_review: becomes confirmed, empty fields filled.
    { id: "g", normalized_name: "gamma partners fund", type: null, country: null, website: "https://www.gamma.example/", source_url: null, check_status: "needs_review" },
  ];
  const split = splitForSave(firms, existing, now, hostOf);
  assert.deepEqual(split.inserts.map((f) => f.name), ["Beta Capital", "Edge Fund"]);
  assert.equal(split.unchanged, 1); // Alpha
  assert.deepEqual(split.updates.map((u) => u.id), ["g"]);
  assert.deepEqual(Object.keys(split.updates[0].patch).sort(), ["check_evidence", "check_reason", "check_status", "checked_at", "country", "source_url", "type"]);
  assert.equal(split.updates[0].patch.website, undefined); // known website kept

  // Second run: everything is already saved and confirmed.
  const afterFirst: ExistingInvestor[] = [
    ...existing.map((e) => ({ ...e, ...(e.id === "g" ? { type: "vc", country: "AE", source_url: "x", check_status: "confirmed" } : {}) })),
    ...split.inserts.map((f, i) => ({ id: `n${i}`, normalized_name: f.normalizedName, type: "vc", country: f.country, website: f.website, source_url: f.sourceUrl, check_status: "confirmed" })),
  ];
  const second = splitForSave(firms, afterFirst, now, hostOf);
  assert.deepEqual([second.inserts.length, second.updates.length, second.unchanged], [0, 0, 4]);
});
