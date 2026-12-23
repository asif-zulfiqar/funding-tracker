// Public Supabase settings for the dashboard. Only NEXT_PUBLIC_ values belong here:
// they are sent to the browser. The secret key is used only in scripts/.

export function getSupabasePublicEnv(): { url: string; publishableKey: string } {
  // Each variable must be read by its full literal name so Next.js can inline it.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url) throw new Error("Missing environment variable NEXT_PUBLIC_SUPABASE_URL");
  if (!publishableKey) {
    throw new Error("Missing environment variable NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  }
  return { url, publishableKey };
}
