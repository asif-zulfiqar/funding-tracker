// Supabase client for Server Components, Server Functions and Route Handlers.
// Uses the publishable key plus the logged-in user's session cookies, so RLS applies.
// Create a new client for every request; never share one between requests.

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabasePublicEnv } from "./env";

export async function createClient() {
  const cookieStore = await cookies();
  const { url, publishableKey } = getSupabasePublicEnv();

  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Server Components cannot set cookies. That is fine here:
          // src/proxy.ts refreshes the session on every request.
        }
      },
    },
  });
}
