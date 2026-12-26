// npm run export:fit
// Writes data/fit-investors.csv: fit investors first, then likely, then review. not_fit is never exported.
// Reads the database only.

import { mkdirSync, writeFileSync } from "node:fs";
import { toCsv } from "../shared/lib/csv.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { buildFitExportRows, FIT_EXPORT_FILE } from "./lib/qualify/export.ts";
import { loadFitInvestors } from "../shared/lib/qualify/store.ts";
import { createScriptClient } from "./lib/supabase.ts";

async function main(): Promise<void> {
  if (process.argv.length > 2) throw new Error(`unknown option "${process.argv[2]}". export:fit takes no options.`);
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);

  const rows = await loadFitInvestors(createScriptClient());
  mkdirSync("data", { recursive: true });
  writeFileSync(FIT_EXPORT_FILE, toCsv(buildFitExportRows(rows)), "utf8");
  const by = (s: string) => rows.filter((r) => r.fit_status === s).length;
  console.log(`Wrote ${rows.length} investor(s) to ${FIT_EXPORT_FILE}: fit ${by("fit")}, likely ${by("likely")}, review ${by("review")}`);
}

main().catch((err: unknown) => {
  console.error(`export:fit failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
