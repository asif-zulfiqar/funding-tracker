// npm run import:sec -- --dry-run     read data/sec-exempt-advisers.csv, print counts, touch nothing
// npm run import:sec                  save the firms to Supabase
//
// Imports venture-capital-only advisers (Form ADV item 2.B(1) = Y) from the SEC's monthly
// "Exempt Investment Advisers" file. They are saved as type vc, check_status confirmed (by the
// SEC record; their website is not opened), status unverified. Firms already saved only get
// their empty fields filled. Safe to run twice. Nothing is fetched and the AI is not called.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COUNTRIES } from "../shared/constants.ts";
import { parseCsv } from "../shared/lib/csv.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import {
  planSecImport,
  REJECT_REASONS,
  SEC_ENCODING,
  SEC_FILE_NAME,
  secInsertRow,
  splitForSave,
  type ExistingInvestor,
} from "./lib/import/sec.ts";
import { createScriptClient } from "./lib/supabase.ts";
import { hostOf } from "../shared/lib/verify/website.ts";

const DATA_DIR = "data";
const BATCH = 500;
const PAGE = 1000;

function findFile(): string {
  let names: string[] = [];
  try {
    names = readdirSync(DATA_DIR);
  } catch {
    // reported below
  }
  const found = names.find((n) => n.toLowerCase() === SEC_FILE_NAME);
  if (!found) {
    throw new Error(`${DATA_DIR}/${SEC_FILE_NAME} not found. Download the SEC "Exempt Investment Advisers" CSV and save it there.`);
  }
  return join(DATA_DIR, found);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const bad = argv.filter((a) => a !== "--dry-run");
  if (bad.length > 0) throw new Error(`unknown option "${bad[0]}". Use --dry-run or nothing.`);
  const dryRun = argv.includes("--dry-run");

  const file = findFile();
  const rows = parseCsv(new TextDecoder(SEC_ENCODING).decode(readFileSync(file)));
  const plan = planSecImport(rows);

  console.log(`SEC exempt advisers: ${file}${dryRun ? " (DRY RUN: the database is not touched)" : ""}`);
  console.log(`Rows read:          ${plan.rowsRead}`);
  console.log(`Newest filing:      ${plan.newestFilingDate ?? "none"}; kept filings from ${plan.cutoffDate ?? "-"}`);
  console.log(`Firms to save:      ${plan.firms.length}`);
  for (const c of COUNTRIES) {
    const n = plan.firms.filter((f) => f.country === c.code).length;
    console.log(`  ${c.code} ${c.name.padEnd(22)} ${n}`);
  }
  console.log("Rows left out:");
  for (const reason of Object.values(REJECT_REASONS)) {
    const n = plan.rejects.get(reason) ?? 0;
    if (n > 0) console.log(`  ${String(n).padStart(5)}  ${reason}`);
  }
  if (dryRun) return;

  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  const db = createScriptClient();

  const existing: ExistingInvestor[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("investors")
      .select("id, normalized_name, type, country, website, source_url, check_status")
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`read investors: ${error.message}. Run migration 20261224000200_investor_checks.sql.`);
    existing.push(...(data as ExistingInvestor[]));
    if (data.length < PAGE) break;
  }

  const now = new Date().toISOString();
  const split = splitForSave(plan.firms, existing, now, hostOf);

  let inserted = 0;
  for (let i = 0; i < split.inserts.length; i += BATCH) {
    const batch = split.inserts.slice(i, i + BATCH).map((f) => secInsertRow(f, now));
    // ignoreDuplicates: a name saved meanwhile is skipped instead of failing the batch.
    const { data, error } = await db
      .from("investors")
      .upsert(batch, { onConflict: "normalized_name", ignoreDuplicates: true })
      .select("id");
    if (error) throw new Error(`insert investors (batch ${i / BATCH + 1}): ${error.message}`);
    inserted += data?.length ?? 0;
    console.log(`  saved batch ${i / BATCH + 1}: ${data?.length ?? 0} new firm(s)`);
  }

  let updated = 0;
  for (const u of split.updates) {
    let query = db.from("investors").update(u.patch).eq("id", u.id);
    // Guard each filled field, so a value saved meanwhile is never overwritten.
    for (const key of ["type", "country", "website", "source_url"]) if (key in u.patch) query = query.is(key, null);
    if ("check_status" in u.patch) query = query.neq("check_status", "confirmed");
    const { error } = await query;
    if (error) throw new Error(`update ${u.firm.name}: ${error.message}`);
    updated++;
  }

  console.log("");
  console.log(`New firms saved:            ${inserted}${inserted < split.inserts.length ? ` (${split.inserts.length - inserted} already there)` : ""}`);
  console.log(`Saved firms updated:        ${updated} (empty fields filled, or marked confirmed)`);
  console.log(`Saved firms left unchanged: ${split.unchanged}`);
  console.log("All are type vc, status unverified. Confirmed by the SEC record; websites were not opened.");
}

main().catch((err: unknown) => {
  console.error(`import:sec failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
