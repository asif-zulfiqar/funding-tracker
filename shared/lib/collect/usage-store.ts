// Reads and writes db_ai_usage: token and search use per model, across runs, for the scripts and the
// dashboard. Written with save_ai_usage() (migration 20261230000300), which never lowers a total.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ModelUsage } from "./usage.ts";

function check<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

export async function loadModelUsage(db: SupabaseClient): Promise<Map<string, ModelUsage>> {
  const rows = check(
    await db.from("db_ai_usage").select("model, tokens_used, searches_used, exhausted_at"),
    "load db_ai_usage",
  ) as { model: string; tokens_used: number; searches_used: number; exhausted_at: string | null }[];
  return new Map(
    rows.map((r) => [
      r.model,
      { tokens: Number(r.tokens_used) || 0, searches: r.searches_used ?? 0, exhausted: r.exhausted_at !== null },
    ]),
  );
}

/** Writes the database's running totals for one model. */
export async function saveModelUsage(db: SupabaseClient, model: string, usage: ModelUsage): Promise<void> {
  check(
    await db.rpc("save_ai_usage", { model_name: model, tokens: usage.tokens, searches: usage.searches, exhausted: usage.exhausted }),
    "save db_ai_usage",
  );
}
