// npm run fix:websites -- --dry-run    list saved websites that are not a firm's own site; change nothing
// npm run fix:websites                 set them to null and reset voice_checked_at for those rows
//
// A website is wrong when websiteRejection refuses it: directories, news and social sites,
// podcasts.apple.com, open.spotify.com, carta.com, and the like. Nothing is fetched.

import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { countByHost, planWebsiteFixes, type SavedWebsite } from "./lib/import/fix-websites.ts";
import { createScriptClient } from "./lib/supabase.ts";

const PAGE = 1000;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const bad = argv.filter((a) => a !== "--dry-run");
  if (bad.length > 0) throw new Error(`unknown option "${bad[0]}". Use --dry-run or nothing.`);
  const dryRun = argv.includes("--dry-run");

  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  const db = createScriptClient();

  const rows: SavedWebsite[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("investors")
      .select("id, name, website")
      .not("website", "is", null)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`read investors: ${error.message}`);
    rows.push(...(data as SavedWebsite[]));
    if (data.length < PAGE) break;
  }

  const fixes = planWebsiteFixes(rows);
  console.log(`Saved websites:        ${rows.length}${dryRun ? " (DRY RUN: nothing is changed)" : ""}`);
  console.log(`Not a firm's own site: ${fixes.length}`);
  for (const [host, n] of countByHost(fixes)) console.log(`  ${String(n).padStart(4)}  ${host}`);
  for (const f of fixes) console.log(`  ${f.name}: ${f.website} (${f.reason})`);
  if (dryRun || fixes.length === 0) return;

  let cleared = 0;
  for (const f of fixes) {
    // .eq("website", ...) keeps a website changed meanwhile.
    const { data, error } = await db
      .from("investors")
      .update({ website: null, voice_checked_at: null })
      .eq("id", f.id)
      .eq("website", f.website)
      .select("id");
    if (error) throw new Error(`clear website of ${f.name}: ${error.message}`);
    cleared += data?.length ?? 0;
  }
  console.log(`\nWebsites cleared: ${cleared} (voice_checked_at reset for the same rows)`);
}

main().catch((err: unknown) => {
  console.error(`fix:websites failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
