// npm run import:all                 import every known investor list present in data/
// npm run import:all -- --dry-run    counts only, touches nothing
//
// The files and their source names are in scripts/lib/directory/formats.ts (KNOWN_FILES).
// Missing files are skipped. A file that fails does not stop the others. Safe to run twice.

import { existsSync } from "node:fs";
import { KNOWN_FILES } from "./lib/directory/formats.ts";
import { bump } from "./lib/directory/plan.ts";
import { importFile, printCounts, type FileResult } from "./lib/directory/run.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";

const errorText = (err: unknown) => redactSecrets(err instanceof Error ? err.message : String(err));

async function main(): Promise<void> {
  const bad = process.argv.slice(2).filter((a) => a !== "--dry-run");
  if (bad.length > 0) throw new Error(`unknown option "${bad[0]}". Use --dry-run or nothing.`);
  const dryRun = process.argv.includes("--dry-run");
  let db = null;
  if (!dryRun) {
    loadLocalEnv();
    const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
    if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
    db = createScriptClient();
  }

  const results: FileResult[] = [];
  const missingFiles: string[] = [];
  const failed: string[] = [];
  for (const { file, source } of KNOWN_FILES) {
    if (!existsSync(file)) {
      missingFiles.push(file);
      continue;
    }
    try {
      results.push(await importFile({ file, source, map: null, db }));
    } catch (err) {
      failed.push(file);
      console.error(`\n${file} failed: ${errorText(err)}`);
    }
  }

  const sum = (pick: (r: FileResult) => number | null) => results.reduce((a, r) => a + (pick(r) ?? 0), 0);
  const skips = new Map<string, number>();
  for (const r of results) for (const [reason, count] of r.skips) bump(skips, reason, count);
  console.log(`\n=== Summary${dryRun ? " (DRY RUN: nothing saved; new and updated are known only in a real run)" : ""} ===`);
  console.log(`Files:     ${results.length} imported, ${missingFiles.length} not in data/${missingFiles.length ? ` (${missingFiles.join(", ")})` : ""}${failed.length ? `, ${failed.length} FAILED (${failed.join(", ")})` : ""}`);
  console.log(`Rows:      ${sum((r) => r.rows)}`);
  if (!dryRun) {
    console.log(`New:       ${sum((r) => r.created)}`);
    console.log(`Updated:   ${sum((r) => r.updated)}`);
    console.log(`Unchanged: ${sum((r) => r.unchanged)}`);
  }
  console.log(`Merged:    ${sum((r) => r.merged)} row(s) into another row of the same investor`);
  printCounts(`Skipped:   ${[...skips.values()].reduce((a, b) => a + b, 0)}`, skips);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(`import:all failed: ${errorText(err)}`);
  process.exitCode = 1;
});
