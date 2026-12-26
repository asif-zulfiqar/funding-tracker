// npm run import:early -- --dry-run    read data/early-stage-investors.csv, print counts, touch nothing
// npm run import:early                 save to Supabase
//
// Columns are found by header name. An investor is matched to a saved one by website host
// first, then by normalized name; a new one is inserted (Fund -> vc, Person -> angel, others
// -> other; status unverified, check_status unchecked, fit_status unchecked). Saved investors
// only get their empty fields filled. Safe to run twice. "Fit for us" is never imported:
// npm run qualify decides fit from the investor's own website. Nothing is fetched, no AI call.

import { existsSync, readFileSync } from "node:fs";
import { COUNTRIES } from "../shared/constants.ts";
import { parseCsv } from "../shared/lib/csv.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { EARLY_FILE, EARLY_REJECTS, EARLY_WARNINGS, planEarly, splitEarly } from "../shared/lib/qualify/early.ts";
import { loadInvestorsForEarly } from "../shared/lib/qualify/store.ts";
import { createScriptClient } from "./lib/supabase.ts";

const BATCH = 500;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const bad = argv.filter((a) => a !== "--dry-run");
  if (bad.length > 0) throw new Error(`unknown option "${bad[0]}". Use --dry-run or nothing.`);
  const dryRun = argv.includes("--dry-run");
  if (!existsSync(EARLY_FILE)) throw new Error(`${EARLY_FILE} not found.`);

  const plan = planEarly(parseCsv(readFileSync(EARLY_FILE, "utf8")));
  const inv = plan.investors;
  const n = (x: number) => String(x).padStart(5);
  const byType = (t: string) => inv.filter((i) => i.type === t).length;

  console.log(`Early-stage investors: ${EARLY_FILE}${dryRun ? " (DRY RUN: the database is not touched)" : ""}`);
  console.log(`Rows read:              ${plan.rowsRead}`);
  console.log(`Investors:              ${inv.length} (vc ${byType("vc")}, angel ${byType("angel")}, other ${byType("other")})`);
  console.log(`Repeats merged:         ${plan.repeats}`);
  console.log(`  with a website:       ${inv.filter((i) => i.website).length}`);
  console.log(`  with early deals:     ${inv.filter((i) => (i.early_deal_count ?? 0) > 0).length} (${inv.reduce((s, i) => s + (i.early_deal_count ?? 0), 0)} deals in all)`);
  console.log(`  with an apply link:   ${inv.filter((i) => i.apply_url).length}`);
  console.log(`  with sector or geography notes: ${inv.filter((i) => i.sector_note || i.geo_note).length}`);
  console.log(`  ready for qualify:    ${inv.filter((i) => i.type !== "angel" && i.website && (i.early_deal_count ?? 0) > 0).length} (not a person, has a website and early deals)`);
  console.log("Investors per country:");
  for (const c of COUNTRIES) console.log(`  ${c.code} ${c.name.padEnd(22)} ${inv.filter((i) => i.country === c.code).length}`);
  const known = new Set<string>(COUNTRIES.map((c) => c.code));
  console.log(`  other countries          ${inv.filter((i) => i.country && !known.has(i.country)).length}`);
  console.log(`  no country (saved null)  ${inv.filter((i) => !i.country).length}`);
  console.log("Rows left out:");
  const rejected = Object.values(EARLY_REJECTS).filter((r) => plan.rejects.has(r));
  if (rejected.length === 0) console.log("      0");
  for (const reason of rejected) console.log(`  ${n(plan.rejects.get(reason) ?? 0)}  ${reason}`);
  console.log("Warnings:");
  const kinds = Object.values(EARLY_WARNINGS).filter((k) => plan.warnings.some((w) => w.kind === k));
  if (kinds.length === 0) console.log("      0");
  for (const kind of kinds) console.log(`  ${n(plan.warnings.filter((w) => w.kind === kind).length)}  ${kind}`);
  if (dryRun) return;

  for (const w of plan.warnings) console.log(`  line ${w.line}: ${w.message}`);

  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  const db = createScriptClient();
  const split = splitEarly(inv, await loadInvestorsForEarly(db));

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
  for (const u of split.updates) {
    let query = db.from("investors").update(u.fills).eq("id", u.id);
    // Each filled field must still be empty, so a value saved meanwhile is never overwritten.
    for (const key of Object.keys(u.fills)) query = query.is(key, null);
    const { data, error } = await query.select("id");
    if (error) throw new Error(`fill ${u.name}: ${error.message}`);
    filled += data?.length ?? 0;
  }

  console.log("");
  console.log(`Matched saved investors:   ${split.matchedByWebsite} by website, ${split.matchedByName} by name`);
  console.log(`New investors saved:       ${inserted}${inserted < split.inserts.length ? ` (${split.inserts.length - inserted} already there; run again)` : ""}`);
  console.log(`Saved investors filled:    ${filled} (empty fields only)`);
  console.log(`Saved investors unchanged: ${split.unchanged}`);
  console.log("All are unverified; fit_status stays unchecked. Next: npm run qualify");
}

main().catch((err: unknown) => {
  console.error(`import:early failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
