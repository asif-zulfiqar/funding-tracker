// npm run export:vc                               all VC firms to data/vc-firms.csv
// npm run export:vc -- --countries PK,AE,QA,SA    only firms based in, or investing in, these countries
// Confirmed firms first, then needs_review, then unchecked. Reads the database only.

import { mkdirSync, writeFileSync } from "node:fs";
import type { CountryCode } from "../shared/constants.ts";
import { parseCountries } from "./lib/collect/tasks.ts";
import { toCsv } from "../shared/lib/csv.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";
import { loadVcFirms } from "./lib/verify/store.ts";
import { buildExportRows, matchesCountries } from "../shared/lib/verify/vc-firms.ts";

const OUT_FILE = "data/vc-firms.csv";

function parseArgs(argv: string[]): CountryCode[] | null {
  let countries: CountryCode[] | null = null;
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].split("=", 2);
    if (name === "--countries") countries = parseCountries(inline ?? argv[++i] ?? "");
    else throw new Error(`unknown option "${argv[i]}". Use --countries.`);
  }
  return countries;
}

async function main(): Promise<void> {
  const countries = parseArgs(process.argv.slice(2));
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);

  const firms = (await loadVcFirms(createScriptClient())).filter((f) => matchesCountries(f, countries));
  const rows = buildExportRows(firms);
  mkdirSync("data", { recursive: true });
  writeFileSync(OUT_FILE, toCsv(rows), "utf8");

  const by = (s: string) => firms.filter((f) => f.check_status === s).length;
  console.log(`Wrote ${firms.length} firm(s) to ${OUT_FILE}${countries ? ` (countries ${countries.join(", ")})` : ""}`);
  console.log(`  confirmed: ${by("confirmed")}, needs review: ${by("needs_review")}, unchecked: ${by("unchecked")}`);
}

main().catch((err: unknown) => {
  console.error(`export:vc failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
