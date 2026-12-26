// Supabase client for the collection scripts only. It uses the SECRET key, which
// bypasses row level security. Never import this file from src/ or shared/.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireEnv } from "../../shared/lib/env.ts";

/** Call loadLocalEnv() first. */
export function createScriptClient(): SupabaseClient {
  const url = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const secretKey = requireEnv("SUPABASE_SECRET_KEY");

  return createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
