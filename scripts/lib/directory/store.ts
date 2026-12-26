// Database reads and writes for the investor list imports, stats and export:all.

import type { SupabaseClient } from "@supabase/supabase-js";
import { SAVED_COLUMNS, updateBatches, type DirSplit, type SavedInvestor } from "./match.ts";

const PAGE = 1000;
const BATCH = 200;
export const DIRECTORY_MIGRATION = "20261226000100_investor_likely_directories.sql";

export async function loadAllInvestors<T>(db: SupabaseClient, columns: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("investors").select(columns).order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(`read investors: ${error.message}. Were all migrations run, up to ${DIRECTORY_MIGRATION}?`);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

export const loadSaved = (db: SupabaseClient) => loadAllInvestors<SavedInvestor>(db, SAVED_COLUMNS);

/** Writes in batches. An update only sends columns that were empty, or lists it adds to. */
export async function saveSplit(db: SupabaseClient, split: DirSplit): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  for (let i = 0; i < split.inserts.length; i += BATCH) {
    // ignoreDuplicates: a name saved meanwhile is skipped instead of failing the batch.
    const { data, error } = await db
      .from("investors")
      .upsert(split.inserts.slice(i, i + BATCH), { onConflict: "normalized_name", ignoreDuplicates: true })
      .select("id");
    if (error) throw new Error(`insert investors (batch ${i / BATCH + 1}): ${error.message}. Safe to run again.`);
    inserted += data?.length ?? 0;
  }
  let updated = 0;
  for (const batch of updateBatches(split.updates, BATCH)) {
    const { data, error } = await db.from("investors").upsert(batch, { onConflict: "id" }).select("id");
    if (error) throw new Error(`update investors: ${error.message}. Safe to run again.`);
    updated += data?.length ?? 0;
  }
  return { inserted, updated };
}
