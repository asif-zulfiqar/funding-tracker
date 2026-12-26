// npm run export:all
// Writes data/investors-all.csv: every saved investor with its source and check_status, fit
// first and not_fit last. Reads the database only.

import { mkdirSync, writeFileSync } from "node:fs";
import { toCsv } from "../shared/lib/csv.ts";
import { ALL_EXPORT_FILE, buildAllExportRows, REPORT_COLUMNS, type ReportRow } from "../shared/lib/directory/report.ts";
import { loadAllInvestors } from "./lib/directory/store.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";

async function main(): Promise<void> {
  if (process.argv.length > 2) throw new Error(`unknown option "${process.argv[2]}". export:all takes no options.`);
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);

  const rows = await loadAllInvestors<ReportRow>(createScriptClient(), REPORT_COLUMNS);
  mkdirSync("data", { recursive: true });
  writeFileSync(ALL_EXPORT_FILE, toCsv(buildAllExportRows(rows)), "utf8");
  console.log(`Wrote ${rows.length} investor(s) to ${ALL_EXPORT_FILE}`);
}

main().catch((err: unknown) => {
  console.error(`export:all failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
