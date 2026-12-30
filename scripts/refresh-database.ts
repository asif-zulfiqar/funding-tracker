// npm run refresh:database
// Fills the dashboard's search table and menu counts again from db_firms ... db_investor_checks.
// npm run import:database does this at its end; run it by hand after changing those tables in
// Supabase, or when an import stopped halfway. Safe to run again.

import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { refreshDatabase } from "./lib/database/refresh.ts";
import { createScriptClient } from "./lib/supabase.ts";

async function main(): Promise<void> {
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  await refreshDatabase(createScriptClient(), console.log);
}

main().catch((err: unknown) => {
  console.error(`refresh:database failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
