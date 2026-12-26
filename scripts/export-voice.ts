// npm run export:voice
// Writes data/voice-vc-firms.csv: VC firms with voice_ai "yes". Reads the database only.

import { mkdirSync, writeFileSync } from "node:fs";
import { toCsv } from "../shared/lib/csv.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";
import { buildVoiceExportRows, proofType, VOICE_EXPORT_FILE } from "./lib/voice/export.ts";
import { loadVoiceFirms } from "./lib/voice/store.ts";

async function main(): Promise<void> {
  if (process.argv.length > 2) throw new Error(`unknown option "${process.argv[2]}". export:voice takes no options.`);
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);

  const firms = await loadVoiceFirms(createScriptClient());
  mkdirSync("data", { recursive: true });
  writeFileSync(VOICE_EXPORT_FILE, toCsv(buildVoiceExportRows(firms)), "utf8");

  const by = (t: string) => firms.filter((f) => proofType(f.voice_evidence) === t).length;
  console.log(`Wrote ${firms.length} Voice AI VC firm(s) to ${VOICE_EXPORT_FILE}`);
  console.log(`  proof: deal ${by("deal")}, firm website ${by("firm website")}, both ${by("both")}`);
}

main().catch((err: unknown) => {
  console.error(`export:voice failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
