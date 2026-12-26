// npm run import:vc
// Imports data/vc-seed.csv (name, country, source_url, and an optional website) into investors
// as unverified, unchecked VC firms. Firms already in the database (same normalized name) are
// skipped, and so are repeats inside the file; a saved firm with no website gets the file's
// website (a saved value is never overwritten). Nothing is fetched and the AI is not called.

import { existsSync, readFileSync } from "node:fs";
import { parseCsv } from "../shared/lib/csv.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";
import { planImport, type ExistingFirm } from "../shared/lib/verify/vc-firms.ts";

const SEED_FILE = "data/vc-seed.csv";
const PAGE = 1000;

async function main(): Promise<void> {
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  if (!existsSync(SEED_FILE)) {
    throw new Error(`${SEED_FILE} not found. Create it with the header line: name,country,source_url`);
  }

  const rows = parseCsv(readFileSync(SEED_FILE, "utf8"));
  const db = createScriptClient();

  // Every investor already saved, page by page.
  const existing = new Map<string, ExistingFirm>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("investors")
      .select("id, normalized_name, website")
      .order("normalized_name")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`read investors: ${error.message}`);
    for (const r of data as { id: string; normalized_name: string; website: string | null }[]) {
      existing.set(r.normalized_name, { id: r.id, website: r.website });
    }
    if (data.length < PAGE) break;
  }

  const plan = planImport(rows, existing);
  for (const w of plan.warnings) console.log(`  line ${w.line}: ${w.message}`);
  for (const bad of plan.invalid) console.log(`  line ${bad.line}: skipped, ${bad.reason}`);

  if (plan.toInsert.length > 0) {
    const { error } = await db.from("investors").insert(
      plan.toInsert.map((r) => ({
        name: r.name,
        normalized_name: r.normalizedName,
        type: "vc",
        country: r.country,
        website: r.website,
        source_url: r.sourceUrl,
        status: "unverified",
        check_status: "unchecked",
      })),
    );
    if (error) throw new Error(`insert investors: ${error.message}`);
  }

  // Fill a missing website only; .is("website", null) keeps a value saved meanwhile.
  let websitesFilled = 0;
  for (const fill of plan.websiteFills) {
    const { data, error } = await db
      .from("investors")
      .update({ website: fill.website })
      .eq("id", fill.id)
      .is("website", null)
      .select("id");
    if (error) throw new Error(`fill website of ${fill.name}: ${error.message}`);
    websitesFilled += data?.length ?? 0;
  }

  console.log(`\nRead ${rows.length - 1} row(s) from ${SEED_FILE}`);
  console.log(`  imported:                ${plan.toInsert.length}`);
  console.log(`  already in the database: ${plan.duplicatesInDatabase.length}`);
  console.log(`  repeated in the file:    ${plan.duplicatesInFile.length}`);
  console.log(`  websites filled in:      ${websitesFilled} (saved firms that had none)`);
  console.log(`  invalid rows:            ${plan.invalid.length}`);
  if (plan.duplicatesInDatabase.length > 0) {
    console.log(`  skipped (already saved): ${plan.duplicatesInDatabase.map((r) => r.name).join(", ")}`);
  }
  console.log("\nAll imported firms are unverified and unchecked. Next: npm run verify");
}

main().catch((err: unknown) => {
  console.error(`import:vc failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
