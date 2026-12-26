// Reads and writes the model_usage table: token and search use per model, across runs.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ModelUsage } from "./usage.ts";

function check<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

export async function loadModelUsage(db: SupabaseClient): Promise<Map<string, ModelUsage>> {
  const rows = check(
    await db.from("model_usage").select("model, tokens_used, searches_used, exhausted_at"),
    "load model_usage",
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
    await db.from("model_usage").upsert(
      {
        model,
        tokens_used: usage.tokens,
        searches_used: usage.searches,
        exhausted_at: usage.exhausted ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "model" },
    ),
    "save model_usage",
  );
}
