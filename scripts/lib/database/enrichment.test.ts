import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildEnrichment, keepResults, NEW_COLUMNS, readOwners, saveEnrichment, totals, type EnrichmentRow } from "./enrichment.ts";

// All investors, people and addresses here are made up.
const INVESTORS = `rank,priority,score,investor,type,country,website,partners,role,partner_emails,partner_email_names,general_email,linkedin,check_size,next_step,why_contact,how_to_contact,contact_link,pakistan_link
1,First,90,Acme Fund,VC firms,"Freedonia, Sylvania",https://acme.example,"Ann Lee, Bo Ray",General Partners,,,,https://linkedin.example/acme,$100K,2. Find the email,"Acme led the Seed round of Widget, in 2026.",Application form,https://acme.example/apply,Based in Freedonia
2,First,80,Beta Fund,VC firms,Freedonia,https://beta.example,Cy Fox,CEO,"di@beta.example, ed@beta.example","Di Orr: di@beta.example, Ed Poe: ed@beta.example",,,,1. Check the email
3,Second,,Gamma Fund,,,,Flo Kay,Partner,"gus@gamma.example, flo@gamma.example","Gus Hill: gus@gamma.example, Flo Kay: flo@gamma.example",hello@gamma.example,,,1. Check the email
4,Second,50,Delta Fund,,,,Hal Moe,Partner,x@delta.example,x@delta.example,,,,1. Check the email
5,Second,40,Epsilon Fund,,,,Ida Noe,Partner,,,,,,2. Find the email
6,First,30,Zeta Fund,,,,,,,,,,,3. Find a partner
`;
const HEADER = "rank,investor,website,partner,role,email,status,email source,checked on,what is still missing\n";
const RESULTS = `${HEADER}1,Acme Fund,https://acme.example,Ann Lee,,ann@acme.example,Unsure,Treg,2026-12-30,Checker answered unknown. Role
2,Beta Fund,https://beta.example,Ed (full name not in our list),,ed@beta.example,Valid,our database,2026-12-30,Full name of Ed. Not the partner in our list. Role
6,Zeta Fund,,,,,Not found,,2026-12-30,No partner found
`;
const rows = buildEnrichment(INVESTORS, RESULTS);
const contact = (r: EnrichmentRow) => [r.partner, r.role, r.email, r.email_status, r.source, r.checked_at, r.note];

test("a finished check: names and roles come from the investor list when it has them", () => {
  assert.deepEqual(contact(rows[0]), ["Ann Lee", "General Partners", "ann@acme.example", "Unsure", "Treg", "2026-12-30", "Checker answered unknown"]);
  // The role in the list is Cy Fox's, not Ed Poe's.
  assert.deepEqual(contact(rows[1]), ["Ed Poe", null, "ed@beta.example", "Valid", "Our database", "2026-12-30", "Not the partner in our list. Role not known"]);
  assert.deepEqual(contact(rows[5]), [null, null, null, "Not found", null, "2026-12-30", "No partner found"]);
  assert.deepEqual([rows[0].rank, rows[0].score, rows[0].country, rows[2].score, rows[2].type], [1, 90, "Freedonia, Sylvania", null, null]);
});

test("why and how to contact an investor come from the file as they are; an empty cell is null", () => {
  const reasons = (r: EnrichmentRow) => NEW_COLUMNS.map((c) => r[c]);
  assert.deepEqual(reasons(rows[0]), ["Acme led the Seed round of Widget, in 2026.", "Application form", "https://acme.example/apply", "Based in Freedonia"]);
  assert.deepEqual(reasons(rows[1]), [null, null, null, null]);
  assert.throws(() => buildEnrichment(INVESTORS.replace("why_contact", "reason"), HEADER), /missing column\(s\) why_contact/);
});

test("without a check a saved email is Not checked yet, with its owner's name, never Valid", () => {
  assert.deepEqual(contact(rows[2]), ["Flo Kay", "Partner", "flo@gamma.example", "Not checked yet", "Our database", null, "Also saved, not checked: Gus Hill: gus@gamma.example. General email, not checked: hello@gamma.example"]);
  assert.deepEqual(contact(rows[3]), [null, null, "x@delta.example", "Not checked yet", "Our database", null, "Our list does not name the owner of this email. Partner in our list: Hal Moe (Partner)"]);
  assert.deepEqual(contact(rows[4]), ["Ida Noe", "Partner", null, "Not checked yet", null, null, null]);
  assert.deepEqual(readOwners("Ann Lee: a@x.example, b@x.example, nothing"), [{ email: "a@x.example", owner: "Ann Lee" }, { email: "b@x.example", owner: null }]);
});

test("files that do not fit stop the import", () => {
  const bad = (line: string) => () => buildEnrichment(INVESTORS, `${HEADER}${line}\n`);
  assert.throws(bad("9,Unknown Fund,,,,,Not found,,2026-12-30,"), /not in investors\.csv: Unknown Fund/);
  assert.throws(bad("1,Acme Fund,,,,a@acme.example,Great,Treg,2026-12-30,"), /status is not one of/);
  assert.throws(bad("1,Acme Fund,,,,a@acme.example,Valid,Treg,,"), /"checked on" does not fit/);
  assert.throws(bad("1,Acme Fund,,,,,Valid,Treg,2026-12-30,"), /Valid, but no email/);
  assert.throws(() => buildEnrichment(INVESTORS.replace("Beta Fund", "acme fund"), HEADER), /there twice/);
  assert.throws(() => buildEnrichment("rank,investor\n", HEADER), /missing column\(s\) priority/);
});

test("again: a newer result wins, an older one and Not checked yet never replace a result", () => {
  const valid = { investor: "Acme Fund", partner: "Bo Ray", role: null, email: "bo@acme.example", email_status: "Valid" as const, note: null, source: "Treg" as const };
  const merge = (row: EnrichmentRow, checked_at: string) => keepResults([row], [{ ...valid, checked_at }]);
  assert.deepEqual([merge(rows[0], "2026-12-31").rows[0].email, merge(rows[0], "2026-12-31").kept], ["bo@acme.example", 1]);
  assert.deepEqual([merge(rows[0], "2026-12-29").rows[0].email, merge(rows[0], "2026-12-29").kept], ["ann@acme.example", 0]);
  const unchecked = { ...rows[0], email: null, email_status: "Not checked yet" as const, checked_at: null, score: 95 };
  const kept = merge(unchecked, "2026-01-01").rows[0];
  assert.deepEqual([kept.email_status, kept.partner, kept.checked_at, kept.score], ["Valid", "Bo Ray", "2026-01-01", 95]);
});

test("totals for each priority and status", () => {
  assert.deepEqual(totals(rows), [
    "First: 3 (Valid 1, Unsure 1, Invalid 0, Not found 1, Not checked yet 0)",
    "Second: 3 (Valid 0, Unsure 0, Invalid 0, Not found 0, Not checked yet 3)",
    "Total: 6 (Valid 1, Unsure 1, Invalid 0, Not found 1, Not checked yet 3)",
  ]);
});

test("saving: twice gives the same rows; a missing table names the migration", async () => {
  let saved: EnrichmentRow[] = [];
  let missing = false;
  let old = false;
  const db = {
    from: () => ({
      select: () => ({ order: () => ({ range: async (from: number, to: number) => (missing ? { data: null, error: { code: "PGRST205", message: "x" } } : { data: saved.slice(from, to + 1), error: null }) }) }),
      upsert: async (all: EnrichmentRow[]) => {
        if (old) return { error: { code: "PGRST204", message: "x" } };
        saved = [...saved.filter((s) => !all.some((r) => r.investor === s.investor)), ...all];
        return { error: null };
      },
    }),
  } as unknown as SupabaseClient;
  const lines: string[] = [];
  await saveEnrichment(db, rows, (line) => lines.push(line));
  const first = structuredClone(saved);
  await saveEnrichment(db, rows, () => {});
  assert.deepEqual(saved, first);
  assert.deepEqual(lines, totals(rows));
  // Results that are no longer in the files stay.
  await saveEnrichment(db, buildEnrichment(INVESTORS, HEADER), (line) => lines.push(line));
  assert.equal(lines[3], "3 saved result(s) kept: the files have none for them, or an older one");
  assert.deepEqual(lines.slice(4), totals(rows));
  old = true;
  await assert.rejects(saveEnrichment(db, rows, () => {}), /Run migration 20261231000200/);
  missing = true;
  await assert.rejects(saveEnrichment(db, rows, () => {}), /Run migration 20261231000100/);
});
