// The dashboard's CSV. Made-up data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv } from "../../../shared/lib/csv.ts";
import { CSV_HEADER, investorsCsv, ROW_COLUMNS, type InvestorRow } from "./rows.ts";

const row = (over: Partial<InvestorRow> = {}): InvestorRow => ({
  id: "1", name: "Example Fund", type: null, country: null, website: null, linkedin_url: null, apply_url: null, contact_names: null, verticals: null,
  check_size: null, leads_rounds: null, geo_note: null, founder_notes: null, early_startups: null, early_deal_count: null, voice_ai: "not_checked",
  voice_startups: null, check_status: "unchecked", fit_status: "unchecked", fit_reason: null, directory_source: null, stages: null,
  is_early: null, is_ai: null, is_b2b: null, geography: "not_stated", ...over,
});
const read = (over: Partial<InvestorRow>) => {
  const [header, cells] = parseCsv(investorsCsv([row(over)]));
  return Object.fromEntries(header.map((h, i) => [h, cells[i]]));
};

test("unknown points say Not stated, never No", () => {
  const r = read({});
  for (const h of ["type", "stage", "AI", "B2B", "geography", "check size", "leads rounds"]) assert.equal(r[h], "Not stated", h);
  assert.equal(read({ is_b2b: false }).B2B, "Consumer only");
  assert.equal(read({ is_early: true }).stage, "Early stage");
});

test("cells that a spreadsheet would run are made text; commas, quotes and line breaks survive", () => {
  const r = read({ name: '=HYPERLINK("http://x.example","y")', contact_names: ["@cmd"], check_size: "+1-2M", founder_notes: '-1+1, "hi"\nthere' });
  assert.equal(r.name, `'=HYPERLINK("http://x.example","y")`);
  assert.equal(r["contact names"], "'@cmd");
  assert.equal(r["check size"], "'+1-2M");
  assert.equal(r["founder notes"], `'-1+1, "hi"\nthere`);
});

test("voice startups are listed once; every row has every column", () => {
  assert.equal(read({ early_startups: ["Voxa", "Talky"], voice_startups: ["voxa", "Echo"] })["voice AI startups backed"], "Voxa; Talky; Echo");
  for (const cells of parseCsv(investorsCsv([row(), row()]))) assert.equal(cells.length, CSV_HEADER.length);
  assert.deepEqual(ROW_COLUMNS.split(", ").sort(), Object.keys(row()).sort());
});
