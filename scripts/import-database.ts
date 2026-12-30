// npm run import:database
// Loads the owner's database (seven lists) and our own investor checks from data/database/.
// At the end it fills the dashboard's search table and menu counts (refresh_database_list and
// refresh_database_menus). Run 20261230000200_owner_database.sql and 20261230000300_database_views.sql first. Safe to run twice: rows with the same id are
// replaced, and ids that are no longer in a file are removed. It does not touch the older tables.

import { existsSync, readFileSync } from "node:fs";
import { parseCsvRows } from "../shared/lib/csv.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { refreshDatabase } from "./lib/database/refresh.ts";
import { createScriptClient } from "./lib/supabase.ts";

const LISTS = [
  { table: "db_firms", file: "data/database/1-investment-firms.csv", rows: 38276 },
  { table: "db_angels", file: "data/database/2-angel-investors.csv", rows: 4785 },
  { table: "db_companies", file: "data/database/3-companies-and-startups.csv", rows: 30212 },
  { table: "db_grants", file: "data/database/4-startup-grants.csv", rows: 559 },
  { table: "db_accelerators", file: "data/database/5-incubators-and-accelerators.csv", rows: 1627 },
  { table: "db_loans", file: "data/database/6-loans-and-credit-lines.csv", rows: 1861 },
  { table: "db_perks", file: "data/database/7-perks-and-credits.csv", rows: 949 },
  { table: "db_investor_checks", file: "data/database/8-our-investor-checks.csv", rows: 9449 },
];
const BATCH = 300;
const TRIES = 4;

async function main(): Promise<void> {
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  const absent = LISTS.filter((l) => !existsSync(l.file)).map((l) => l.file);
  if (absent.length > 0) throw new Error(`file(s) not found: ${absent.join(", ")}`);
  const db = createScriptClient();

  let total = 0;
  let good = true;
  for (const { table, file, rows: expected } of LISTS) {
    const [header, ...lines] = parseCsvRows(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    const rows = lines
      .filter((l) => l.some((v) => v.trim() !== ""))
      .map((l, i) => ({ id: i + 1, ...Object.fromEntries(header.map((h, c) => [h.trim(), l[c]?.trim() || null])) }));
    if (rows.length !== expected) throw new Error(`${file}: ${rows.length} row(s) read, ${expected} expected. Copy the file again.`);
    for (let from = 0; from < rows.length; from += BATCH) {
      const part = rows.slice(from, from + BATCH);
      for (let attempt = 1; ; attempt++) {
        const { error } = await db.from(table).upsert(part, { onConflict: "id" });
        if (!error) break;
        if (attempt === TRIES) throw new Error(`${table}, row ${from + 1}: ${error.message}`);
        await new Promise((r) => setTimeout(r, attempt * 2000));
      }
      process.stdout.write(`\r${table}: ${Math.min(from + BATCH, rows.length)} of ${rows.length}`);
    }
    const old = await db.from(table).delete().gt("id", rows.length);
    if (old.error) throw new Error(`${table}: ${old.error.message}`);
    const { count, error } = await db.from(table).select("id", { count: "exact", head: true });
    if (error) throw new Error(`${table}: ${error.message}`);
    const same = count === rows.length;
    good &&= same;
    total += count ?? 0;
    console.log(`\r${table}: ${count} row(s) in the database, ${rows.length} in the file ${same ? "OK" : "DIFFERENT"}`);
  }
  const fit = await db.from("db_investor_checks").select("record_table, record_id, record_name").in("fit_status", ["Fit", "Likely"]);
  if (fit.error) throw new Error(`fit list: ${fit.error.message}`);
  let right = 0;
  for (const [table, column] of [["db_firms", "investor_name"], ["db_angels", "investor_name"], ["db_accelerators", "program_name"]]) {
    const mine = fit.data.filter((f) => f.record_table === table);
    for (let i = 0; i < mine.length; i += 100) {
      const part = mine.slice(i, i + 100);
      const found = await db.from(table).select(`id, name:${column}`).in("id", part.map((f) => f.record_id));
      if (found.error) throw new Error(`fit list: ${found.error.message}`);
      const names = new Map((found.data as unknown as { id: number; name: string }[]).map((r) => [r.id, r.name]));
      right += part.filter((f) => names.get(f.record_id) === f.record_name.trim()).length;
    }
  }
  good &&= right === fit.data.length && right === 317;
  console.log(`Fit list: ${right} of 317 point to the right investor`);
  console.log(`Total: ${total} row(s) ${good ? "OK" : "DIFFERENT"}`);
  if (!good) process.exitCode = 1;
  await refreshDatabase(db, console.log);
}

main().catch((err: unknown) => {
  console.error(`\nimport:database failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
