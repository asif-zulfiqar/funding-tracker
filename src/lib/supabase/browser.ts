// Supabase client for Client Components ("use client").
// Uses the publishable key plus the logged-in user's session cookies, so RLS applies.

import { createBrowserClient } from "@supabase/ssr";
import { getSupabasePublicEnv } from "./env";

export function createClient() {
  const { url, publishableKey } = getSupabasePublicEnv();
  return createBrowserClient(url, publishableKey);
}
