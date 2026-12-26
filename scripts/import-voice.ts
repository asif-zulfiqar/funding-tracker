// npm run import:voice -- --dry-run    read data/voice-deals.csv, print counts, touch nothing
// npm run import:voice                 save to Supabase
//
// Each row is a Voice AI deal: investor, investor_country, investor_website, startup, stage,
// date, source_url. An investor is matched to a saved one by website host first, then by
// normalized name; a new one is inserted (type vc, or other for Y Combinator, Alchemist,
// Forum Ventures and Antler; check_status unchecked, status unverified). It gets voice_ai
// "yes", the startup in voice_startups and the deal in voice_evidence. Only empty fields are
// filled. Safe to run twice. The source URLs are never opened and the AI is not called.

import { existsSync, readFileSync } from "node:fs";
import { COUNTRIES } from "../shared/constants.ts";
import { parseCsv } from "../shared/lib/csv.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";
import { DEAL_COLUMNS, DEAL_REJECTS, DEAL_WARNINGS, planDeals, splitDeals, VOICE_DEALS_FILE } from "../shared/lib/voice/deals.ts";
import { loadInvestorsForDeals } from "./lib/voice/store.ts";

const BATCH = 500;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const bad = argv.filter((a) => a !== "--dry-run");
  if (bad.length > 0) throw new Error(`unknown option "${bad[0]}". Use --dry-run or nothing.`);
  const dryRun = argv.includes("--dry-run");
  if (!existsSync(VOICE_DEALS_FILE)) {
    throw new Error(`${VOICE_DEALS_FILE} not found. Create it with the header line: ${DEAL_COLUMNS.join(",")}`);
  }

  const plan = planDeals(parseCsv(readFileSync(VOICE_DEALS_FILE, "utf8")));
  const { investors } = plan;
  const startups = new Set(investors.flatMap((i) => i.startups.map((s) => s.toLowerCase())));
  const n = (s: string) => String(s).padStart(5);

  console.log(`Voice AI deals: ${VOICE_DEALS_FILE}${dryRun ? " (DRY RUN: the database is not touched)" : ""}`);
  console.log(`Rows read:             ${plan.rowsRead}`);
  console.log(`Deals kept:            ${plan.deals} (repeated rows counted once)`);
  console.log(`Voice AI startups:     ${startups.size}`);
  console.log(`Investors:             ${investors.length} (vc ${investors.filter((i) => i.type === "vc").length}, other ${investors.filter((i) => i.type === "other").length})`);
  console.log(`  with a website:      ${investors.filter((i) => i.website).length}`);
  console.log("Investors per country:");
  for (const c of COUNTRIES) console.log(`  ${c.code} ${c.name.padEnd(22)} ${investors.filter((i) => i.country === c.code).length}`);
  const known = new Set<string>(COUNTRIES.map((c) => c.code));
  console.log(`  other countries          ${investors.filter((i) => i.country && !known.has(i.country)).length}`);
  console.log(`  no country (saved null)  ${investors.filter((i) => !i.country).length}`);
  console.log("Rows left out:");
  const rejected = Object.values(DEAL_REJECTS).filter((r) => plan.rejects.has(r));
  if (rejected.length === 0) console.log("      0");
  for (const reason of rejected) console.log(`  ${n(String(plan.rejects.get(reason)))}  ${reason}`);
  console.log("Warnings:");
  const kinds = Object.values(DEAL_WARNINGS).filter((k) => plan.warnings.some((w) => w.kind === k));
  if (kinds.length === 0) console.log("      0");
  for (const kind of kinds) console.log(`  ${n(String(plan.warnings.filter((w) => w.kind === kind).length))}  ${kind}`);
  if (dryRun) return;

  for (const w of plan.warnings) console.log(`  line ${w.line}: ${w.message}`);

  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  const db = createScriptClient();

  const split = splitDeals(investors, await loadInvestorsForDeals(db));

  let inserted = 0;
  for (let i = 0; i < split.inserts.length; i += BATCH) {
    // ignoreDuplicates: a name saved meanwhile is skipped instead of failing the batch.
    const { data, error } = await db
      .from("investors")
      .upsert(split.inserts.slice(i, i + BATCH), { onConflict: "normalized_name", ignoreDuplicates: true })
      .select("id");
    if (error) throw new Error(`insert investors (batch ${i / BATCH + 1}): ${error.message}`);
    inserted += data?.length ?? 0;
  }

  let filled = 0;
  let voiceUpdated = 0;
  for (const u of split.updates) {
    if (Object.keys(u.fills).length > 0) {
      let query = db.from("investors").update(u.fills).eq("id", u.id);
      // Each filled field must still be empty, so a value saved meanwhile is never overwritten.
      for (const key of Object.keys(u.fills)) query = query.is(key, null);
      const { data, error } = await query.select("id");
      if (error) throw new Error(`fill ${u.name}: ${error.message}`);
      filled += data?.length ?? 0;
    }
    if (Object.keys(u.voice).length > 0) {
      const { error } = await db.from("investors").update(u.voice).eq("id", u.id);
      if (error) throw new Error(`update ${u.name}: ${error.message}`);
      voiceUpdated++;
    }
  }

  console.log("");
  console.log(`Matched saved investors:      ${split.matchedByWebsite} by website, ${split.matchedByName} by name`);
  console.log(`New investors saved:          ${inserted}${inserted < split.inserts.length ? ` (${split.inserts.length - inserted} already there; run again)` : ""}`);
  console.log(`Saved investors updated:      ${voiceUpdated} with Voice AI deals, ${filled} with empty fields filled`);
  console.log(`Saved investors unchanged:    ${split.unchanged}`);
  console.log("New investors are unverified and unchecked. Next: npm run scan:voice, then npm run export:voice");
}

main().catch((err: unknown) => {
  console.error(`import:voice failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
