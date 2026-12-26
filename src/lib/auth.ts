// The login check used wherever data is read or changed. src/proxy.ts checks too, but a page,
// action or route must never rely on that alone.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

export interface Session {
  /** The logged-in user's own client: publishable key plus their session, so row level security applies. */
  db: SupabaseClient;
  email: string | null;
}

export async function getSession(): Promise<Session | null> {
  const db = await createClient();
  const { data, error } = await db.auth.getClaims();
  if (error || !data?.claims) return null;
  return { db, email: typeof data.claims.email === "string" ? data.claims.email : null };
}
