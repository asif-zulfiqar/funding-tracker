// npm run refresh:facts
// Fills all_investor_facts again: the AI, B2B, Geography, Voice AI, Leads rounds, Has early deals,
// Check status and "Our requirements" filters of the All and Investors tabs. Run it after commands
// that change public.investors (qualify, scan:fit, scan:voice, verify, imports). Safe to run again.

import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { refreshFacts } from "./lib/master/facts.ts";
import { createScriptClient } from "./lib/supabase.ts";

async function main(): Promise<void> {
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  for (const line of await refreshFacts(createScriptClient())) console.log(line);
}

main().catch((err: unknown) => {
  console.error(`refresh:facts failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
