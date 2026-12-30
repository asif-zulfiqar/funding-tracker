// npm run backup:old
// Saves every row of the older tables to data/backup/ on this computer, one file for each table
// (one JSON object on each line). Read only: it changes nothing in the database.

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";

const TABLES = [
  "investors", "startups", "funding_rounds", "round_investors", "round_sources", "resources", "raw_articles",
  "collect_tasks", "crawl_progress", "model_usage", "all_investors", "all_people", "all_companies", "all_programs",
  "all_investor_facts", "master_saved_menus", "voice_ai_companies",
];
const PAGE = 1000;
/** The primary key of each table whose key is not "id": pages must never overlap. */
const KEYS: Record<string, string[]> = {
  round_investors: ["round_id", "investor_id"],
  round_sources: ["round_id", "article_id"],
  collect_tasks: ["task_key"],
  crawl_progress: ["source"],
  model_usage: ["model"],
  master_saved_menus: ["list"],
  voice_ai_companies: ["row_no"],
};

async function main(): Promise<void> {
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  const db = createScriptClient();
  const dir = "data/backup";
  mkdirSync(dir, { recursive: true });
  let good = true;
  for (const table of TABLES) {
    const head = await db.from(table).select("*", { count: "exact" }).limit(1);
    if (head.error) {
      console.log(`${table}: NOT SAVED (${head.error.message})`);
      good = false;
      continue;
    }
    const total = head.count ?? 0;
    const file = `${dir}/${table}.jsonl`;
    writeFileSync(file, "");
    const keys = KEYS[table] ?? ["id"];
    let saved = 0;
    while (saved < total) {
      let query = db.from(table).select("*");
      for (const key of keys) query = query.order(key);
      const { data, error } = await query.range(saved, saved + PAGE - 1);
      if (error) throw new Error(`${table}: ${error.message}`);
      if (data.length === 0) break;
      appendFileSync(file, data.map((row) => JSON.stringify(row)).join("\n") + "\n");
      saved += data.length;
      process.stdout.write(`\r${table}: ${saved} of ${total}`);
    }
    const same = saved === total;
    good &&= same;
    console.log(`\r${table}: ${saved} of ${total} row(s) saved ${same ? "OK" : "DIFFERENT"}`);
  }
  console.log(good ? "Backup complete: OK" : "Backup NOT complete. Do not delete anything yet.");
  if (!good) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(`\nbackup failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
