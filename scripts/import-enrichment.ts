// npm run import:enrichment
// Loads the owner's First and Second Priority investors (data/enrichment/investors.csv) and the
// finished contact checks (data/enrichment/first-results.csv) into db_enrichment, for the
// "Enrichment" list. Run the migrations 20261231000100_enrichment.sql and
// 20261231000200_enrichment_contact.sql first. Safe to run again: a newer
// result replaces an older one, and "Not checked yet" never replaces a result. No web, no AI.

import { existsSync, readFileSync } from "node:fs";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { buildEnrichment, saveEnrichment } from "./lib/database/enrichment.ts";
import { createScriptClient } from "./lib/supabase.ts";

const INVESTORS = "data/enrichment/investors.csv";
const RESULTS = "data/enrichment/first-results.csv";

async function main(): Promise<void> {
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  const absent = [INVESTORS, RESULTS].filter((file) => !existsSync(file));
  if (absent.length > 0) throw new Error(`file(s) not found: ${absent.join(", ")}`);
  const rows = buildEnrichment(readFileSync(INVESTORS, "utf8"), readFileSync(RESULTS, "utf8"));
  console.log(`${rows.length} investor(s) in ${INVESTORS}`);
  await saveEnrichment(createScriptClient(), rows, console.log);
}

main().catch((err: unknown) => {
  console.error(`\nimport:enrichment failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
