// npm run stats
// Prints how many investors are saved, by type, source, country, check_status and fit_status,
// and how many have a website, stage, AI, B2B, geography and check size. Reads only; counts
// only, never names.

import { buildStats, REPORT_COLUMNS, type ReportRow } from "../shared/lib/directory/report.ts";
import { loadAllInvestors } from "./lib/directory/store.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";

async function main(): Promise<void> {
  if (process.argv.length > 2) throw new Error(`unknown option "${process.argv[2]}". stats takes no options.`);
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);

  const stats = buildStats(await loadAllInvestors<ReportRow>(createScriptClient(), REPORT_COLUMNS));
  const line = (label: string, n: number) => console.log(`${String(n).padStart(7)}  ${label}`);
  console.log(`Investors: ${stats.total}`);
  for (const { title, counts } of stats.by) {
    console.log(`\n${title}`);
    for (const [label, n] of counts) line(label, n);
  }
  console.log("\nInvestors with (from a website, a deal or a list)");
  for (const [label, n] of stats.have) line(label, n);
}

main().catch((err: unknown) => {
  console.error(`stats failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
