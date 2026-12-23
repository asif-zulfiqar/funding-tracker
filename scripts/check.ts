// npm run check
// Checks that .env.local has the required variables (names only, never values)
// and that every table can be reached with the secret key, while anonymous
// access with the publishable key is blocked.

import { createClient } from "@supabase/supabase-js";
import { TABLES } from "../shared/constants.ts";
import { loadLocalEnv, missingVars } from "./lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";

const REQUIRED = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SECRET_KEY",
] as const;

// Not needed until the AI step, so only a warning for now.
const NEEDED_LATER = ["AI_API_KEY", "AI_BASE_URL", "AI_MODELS"] as const;

let failed = false;
const ok = (msg: string) => console.log(`  OK    ${msg}`);
const warn = (msg: string) => console.log(`  WARN  ${msg}`);
const fail = (msg: string) => {
  failed = true;
  console.log(`  FAIL  ${msg}`);
};

console.log("\nEnvironment");
if (loadLocalEnv()) ok(".env.local loaded");
else warn(".env.local not found; using variables from the shell only");

const missing = missingVars(REQUIRED);
if (missing.length === 0) ok("all required variables are set");
for (const name of missing) fail(`missing ${name}`);
for (const name of missingVars(NEEDED_LATER)) warn(`missing ${name} (not needed until the AI step)`);

const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
if (publishableKey.startsWith("sb_secret_")) {
  fail("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a secret key; it would be sent to browsers");
}

if (missing.length > 0) {
  console.log("\nSkipping database checks until the required variables are set.\n");
  process.exit(1);
}

console.log("\nTables (secret key)");
const admin = createScriptClient();
for (const table of TABLES) {
  // Every table has created_at, so it is a cheap column to select.
  const { count, error } = await admin
    .from(table)
    .select("created_at", { count: "exact" })
    .limit(1);
  if (error) fail(`${table}: ${error.message || `request failed (${error.code})`}`);
  else ok(`${table} (${count ?? 0} rows)`);
}

console.log("\nAnonymous access (publishable key, must be blocked)");
const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, publishableKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
for (const table of TABLES) {
  const { data, error, status } = await anon.from(table).select("created_at").limit(1);
  if (error) {
    if (error.code === "42501" || status === 401 || status === 403) ok(`${table} blocked`);
    else fail(`${table}: ${error.message || `request failed (${error.code})`}`);
  } else if (data.length > 0) {
    fail(`${table} is readable without a login; run the row level security migration`);
  } else {
    ok(`${table} returns no rows`);
  }
}

console.log(failed ? "\nCheck failed.\n" : "\nAll checks passed.\n");
process.exit(failed ? 1 : 0);
