// npm run import:master   (or: node scripts/import-master.ts)
// Loads the four cleaned lists from data/ into all_investors, all_people, all_companies and
// all_programs. Run 20261229000100_master_lists.sql first. Safe to run twice: each run replaces
// the rows with the same id and removes ids that are no longer in the file. At the end it matches the
// investors table again (npm run refresh:facts), because an id can now be another investor.

import { existsSync, readFileSync } from "node:fs";
import { parseCsvRows } from "../shared/lib/csv.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { refreshFacts } from "./lib/master/facts.ts";
import { createScriptClient } from "./lib/supabase.ts";

const LISTS = [
  { table: "all_investors", file: "data/1-investors.csv" },
  { table: "all_people", file: "data/2-people-and-angels.csv" },
  { table: "all_companies", file: "data/3-funded-companies.csv" },
  { table: "all_programs", file: "data/4-grants-credits-programs.csv" },
];
const BATCH = 500;
const TRIES = 4;

async function main(): Promise<void> {
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  const absent = LISTS.filter((l) => !existsSync(l.file)).map((l) => l.file);
  if (absent.length > 0) throw new Error(`file(s) not found: ${absent.join(", ")}`);
  const db = createScriptClient();

  for (const { table, file } of LISTS) {
    const [header, ...lines] = parseCsvRows(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    const rows = lines
      .filter((l) => l.some((v) => v.trim() !== ""))
      .map((l, i) => ({ id: i + 1, ...Object.fromEntries(header.map((h, c) => [h.trim(), l[c]?.trim() || null])) }));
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
    console.log(`\r${table}: ${count} row(s) in the database, ${rows.length} in the file ${count === rows.length ? "OK" : "DIFFERENT"}`);
  }
  for (const line of await refreshFacts(db)) console.log(line);
}

main().catch((err: unknown) => {
  console.error(`\nimport:master failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
