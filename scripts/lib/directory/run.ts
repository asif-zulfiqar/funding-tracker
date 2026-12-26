// Imports one investor list file; shared by npm run import:directory and import:all.
// Prints counts only, never names.

import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseCsvRows } from "../../../shared/lib/csv.ts";
import { FORMATS } from "./formats.ts";
import { splitDirectory } from "./match.ts";
import { bump, planDirectory, type DirPlan } from "./plan.ts";
import { loadSaved, saveSplit } from "./store.ts";

export interface FileResult {
  rows: number;
  /** Null in a dry run: the database is not read. */
  created: number | null;
  updated: number | null;
  unchanged: number | null;
  merged: number;
  skips: Map<string, number>;
}

const n = (x: number) => String(x).padStart(6);
const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

export function printCounts(title: string, counts: Map<string, number>): void {
  console.log(`${title}${counts.size === 0 ? " none" : ""}`);
  for (const [reason, count] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`${n(count)}  ${reason}`);
}

function printPlan(plan: DirPlan): void {
  const inv = plan.investors;
  const count = (test: (i: (typeof inv)[number]) => unknown) => inv.filter(test).length;
  console.log(`Format:    ${plan.format === "mapped" ? "from --map" : FORMATS[plan.format].label}`);
  console.log(`Rows:      ${plan.rowsRead}`);
  console.log(`Investors: ${inv.length} (vc ${count((i) => i.type === "vc")}, angel ${count((i) => i.type === "angel")}, other ${count((i) => i.type === "other")}${count((i) => !i.type) ? `, no type ${count((i) => !i.type)}` : ""})`);
  console.log(`Merged:    ${plan.merged} row(s) into another row of the same investor`);
  console.log(`With:      website ${count((i) => i.website)}, LinkedIn ${count((i) => i.linkedin_url)}, country ${count((i) => i.country)}, stage ${count((i) => i.stages)}, verticals ${count((i) => i.verticals)}, check size ${count((i) => i.check_size)}`);
}

/** db null = dry run: nothing is read from or written to the database. */
export async function importFile(opts: { file: string; source: string; map: string | null; db: SupabaseClient | null }): Promise<FileResult> {
  const plan = planDirectory(parseCsvRows(readFileSync(opts.file, "utf8")), opts.map);
  console.log(`\n${opts.file} -> "${opts.source}"${opts.db ? "" : " (DRY RUN: the database is not touched)"}`);
  printPlan(plan);
  const skips = new Map(plan.skips);
  const result: FileResult = { rows: plan.rowsRead, created: null, updated: null, unchanged: null, merged: plan.merged, skips };
  if (opts.db) {
    const split = splitDirectory(plan.investors, await loadSaved(opts.db), opts.source);
    const saved = await saveSplit(opts.db, split);
    for (const [reason, count] of split.skips) bump(skips, reason, count);
    const late = split.inserts.length - saved.inserted;
    if (late > 0) bump(skips, "name saved by another run meanwhile; run again", late);
    result.merged += split.sameSaved;
    Object.assign(result, { created: saved.inserted, updated: saved.updated, unchanged: split.unchanged });
    console.log(`Matched:   ${split.matchedByWebsite} by website, ${split.matchedByLinkedin} by LinkedIn, ${split.matchedByName} by name${split.sameSaved ? ` (${split.sameSaved} to a saved investor another one matched too)` : ""}`);
    console.log(`New:       ${saved.inserted}`);
    console.log(`Updated:   ${saved.updated} (empty fields filled, source added)`);
    console.log(`Unchanged: ${split.unchanged}`);
  }
  printCounts(`Skipped rows: ${total(skips)}`, skips);
  printCounts("Notes:", plan.warnings);
  return result;
}
