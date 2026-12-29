// Matches public.investors to all_investors again, in the database (function
// refresh_investor_facts of migration 20261230000100), and returns the counts as lines of text.

import type { SupabaseClient } from "@supabase/supabase-js";

export async function refreshFacts(db: SupabaseClient): Promise<string[]> {
  const { data, error } = await db.rpc("refresh_investor_facts");
  if (error?.code === "PGRST202") throw new Error("refresh_investor_facts is missing. Run migration 20261230000100_investor_facts.sql.");
  if (error) throw new Error(`refresh_investor_facts: ${error.message || error.code}`);
  return ((data ?? []) as { result: string; rows: number }[]).map((r) => `${r.result}: ${r.rows}`);
}
