// npm run check
// Checks that .env.local has the required variables (names only, never values)
// and that the owner's database, which the dashboard reads, can be reached with the secret key,
// while anonymous access with the publishable key is blocked. The older tables are only needed by
// the older scripts: when one is gone, that is a warning.

import { createClient } from "@supabase/supabase-js";
import { TABLES, type TableName } from "../shared/constants.ts";
import { CONTACT_MIGRATION, ENRICHMENT_MIGRATION, NEW_COLUMNS, totals } from "./lib/database/enrichment.ts";
import { DATABASE_TABLES } from "./lib/database/refresh.ts";
import { resolveModel } from "../shared/lib/collect/dashscope.ts";
import { checkBaseUrl, FREE_SEARCH_CUTOFF, isPastFreeCutoff } from "../shared/lib/collect/guards.ts";
import { DEFAULT_MAX_TOKENS } from "../shared/lib/collect/usage.ts";
import { loadLocalEnv, missingVars } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";

const REQUIRED = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SECRET_KEY",
] as const;

// Needed by npm run collect, not by the dashboard or the database checks below.
const AI_VARS = ["AI_API_KEY", "AI_BASE_URL", "AI_MODELS"] as const;

// Columns added by later migrations, to confirm those migrations were run.
const COLUMN_CHECKS: readonly { table: TableName; columns: string; migration: string }[] = [
  { table: "investors", columns: "website, stages, focus, source_url, status", migration: "20261223000300" },
  {
    table: "investors",
    columns: "invests_in, linkedin_url, contact_url, portfolio_url, last_investment, check_status, check_reason, check_evidence, checked_at",
    migration: "20261224000200",
  },
  { table: "investors", columns: "voice_ai, voice_startups, voice_evidence, voice_checked_at", migration: "20261224000300" },
  {
    table: "investors",
    columns: "early_startups, early_deal_count, last_early_deal, sector_note, geo_scope, geo_note, b2b, ai_focus, apply_url, fit_status, fit_reason, fit_evidence, fit_checked_at",
    migration: "20261225000100",
  },
  {
    table: "investors",
    columns: "contact_names, verticals, check_size, leads_rounds, cold_investments, founder_notes, directory_source, directory_data",
    migration: "20261226000100",
  },
  { table: "investors", columns: "fit_scanned_at, fit_scan", migration: "20261228000100" },
];

// The owner's database (npm run import:database) and the views the dashboard reads it through.
const DATABASE_MIGRATION = "20261230000200";
const DASHBOARD_MIGRATION = "20261230000300";
const DASHBOARD_VIEWS = [
  "db_view_all", "db_view_fit", "db_view_firms", "db_view_angels", "db_view_companies", "db_view_grants", "db_view_accelerators", "db_view_loans", "db_view_perks",
] as const;

// The older master lists (npm run import:master) and their views.
const MASTER_TABLES = ["all_investors", "all_people", "all_companies", "all_programs"] as const;
const FACTS_MIGRATION = "20261230000100";
const MASTER_VIEWS = ["master_investors", "master_people", "master_companies", "master_programs", "master_all"] as const;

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
for (const name of missingVars(AI_VARS)) fail(`missing ${name} (needed for npm run collect)`);
if (process.env.AI_BASE_URL?.trim()) {
  const problem = checkBaseUrl(process.env.AI_BASE_URL);
  if (problem) fail(problem);
  else ok("AI_BASE_URL ends with /api/v1 (native DashScope API)");
}
if (isPastFreeCutoff(new Date())) {
  fail(`free search period is over: npm run collect refuses to run from ${FREE_SEARCH_CUTOFF.toISOString()}`);
}

const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
if (publishableKey.startsWith("sb_secret_")) {
  fail("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a secret key; it would be sent to browsers");
}

if (missing.length > 0) {
  console.log("\nSkipping database checks until the required variables are set.\n");
  process.exit(1);
}

/** The table, view or function does not exist (any more). */
const isGone = (error: { code?: string }) => ["PGRST205", "PGRST202", "42P01", "42883"].includes(error.code ?? "");
/** Older tables may be deleted one day: only the older scripts need them. */
const oldProblem = (name: string, error: { code?: string; message: string }, migration?: string) =>
  isGone(error) ? warn(`${name} is gone; only the older scripts need it`) : fail(`${name}: ${error.message || `request failed (${error.code})`}${migration ? `. Run migration ${migration}.` : ""}`);

const admin = createScriptClient();
console.log("\nThe owner's database, for the dashboard (secret key)");
for (const table of [...DATABASE_TABLES, "db_investor_checks"]) {
  const { count, error } = await admin.from(table).select("id", { count: "exact" }).limit(1);
  if (error) {
    fail(`${table}: ${error.message || error.code}. Run migration ${DATABASE_MIGRATION}.`);
    continue;
  }
  if (!count) {
    warn(`${table} is empty; run npm run import:database`);
    continue;
  }
  if (table === "db_investor_checks") {
    ok(`${table} (${count} rows)`);
    continue;
  }
  const shown = await admin.from("db_records").select("record_id", { count: "exact" }).eq("record_table", table).limit(1);
  if (shown.error) fail(`db_records: ${shown.error.message || shown.error.code}. Run migration ${DASHBOARD_MIGRATION}.`);
  else if (shown.count !== count) fail(`${table}: ${count} rows, but ${shown.count} on the dashboard; run npm run refresh:database`);
  else ok(`${table} (${count} rows, all on the dashboard)`);
}
{
  const { data, error } = await admin.from("db_saved_menus").select("list");
  if (error) fail(`db_saved_menus: ${error.message || error.code}. Run migration ${DASHBOARD_MIGRATION}.`);
  else if (data.length < DASHBOARD_VIEWS.length) fail(`db_saved_menus has ${data.length} of ${DASHBOARD_VIEWS.length} tabs; run npm run refresh:database`);
  else ok("db_saved_menus (menu counts of all tabs)");
}
{
  const { data, error } = await admin.from("db_enrichment").select("priority, email_status");
  if (error) fail(`db_enrichment: ${error.message || error.code}. Run migration ${ENRICHMENT_MIGRATION}.`);
  else if (data.length === 0) warn("db_enrichment is empty; run npm run import:enrichment");
  else for (const line of totals(data as { priority: string; email_status: string }[])) ok(`db_enrichment, ${line}`);

  const { count, error: missing } = await admin.from("db_enrichment").select(NEW_COLUMNS.join(", "), { count: "exact" }).not("why_contact", "is", null).limit(1);
  if (missing) fail(`db_enrichment (${NEW_COLUMNS.join(", ")}): ${missing.message || missing.code}. Run migration ${CONTACT_MIGRATION}.`);
  else if (!count) warn("db_enrichment has no reasons to contact yet; run npm run import:enrichment");
  else ok(`db_enrichment, why_contact filled for ${count}`);
}

console.log("\nOlder tables, for the older scripts (secret key)");
for (const table of TABLES) {
  // Every table has created_at, so it is a cheap column to select.
  const { count, error } = await admin
    .from(table)
    .select("created_at", { count: "exact" })
    .limit(1);
  if (error) oldProblem(table, error);
  else ok(`${table} (${count ?? 0} rows)`);
}

console.log("\nOlder master lists (secret key)");
for (const table of MASTER_TABLES) {
  const { count, error } = await admin.from(table).select("id", { count: "exact" }).limit(1);
  if (error) oldProblem(table, error, "20261229000100");
  else if (!count) warn(`${table} is empty; run npm run import:master`);
  else ok(`${table} (${count} rows)`);
}

{
  const facts = () => admin.from("all_investor_facts").select("id", { count: "exact" }).limit(1);
  const [all, matched] = await Promise.all([facts(), facts().in("match", ["website", "name"])]);
  const error = all.error ?? matched.error;
  if (error) oldProblem("all_investor_facts", error, FACTS_MIGRATION);
  else if (!all.count) warn("all_investor_facts is empty; run npm run refresh:facts");
  else ok(`all_investor_facts (${matched.count} investors matched, ${all.count - (matched.count ?? 0)} not)`);

  const saved = await admin.from("master_saved_menus").select("list");
  if (saved.error) oldProblem("master_saved_menus", saved.error, FACTS_MIGRATION);
  else if (saved.data.length < 2) warn("master_saved_menus is empty; run npm run refresh:facts");
  else ok("master_saved_menus (All and Investors)");
}

console.log("\nColumns of the older tables (secret key)");
for (const { table, columns, migration } of COLUMN_CHECKS) {
  const { error } = await admin.from(table).select(columns).limit(1);
  if (error) oldProblem(`${table} (${columns})`, error, migration);
  else ok(`${table}: ${columns}`);
}

const models = (process.env.AI_MODELS ?? "").split(",").map((m) => m.trim()).filter(Boolean);
if (models.length > 0) {
  console.log(`\nModel use so far (limit ${DEFAULT_MAX_TOKENS.toLocaleString("en-US")} tokens per model by default)`);
  const { data, error } = await admin.from("db_ai_usage").select("model, tokens_used, searches_used, exhausted_at");
  if (error) fail(`db_ai_usage: ${error.message || error.code}. Run migration ${DASHBOARD_MIGRATION}.`);
  else {
    for (const entry of models) {
      const name = resolveModel(entry).model;
      const row = (data as { model: string; tokens_used: number; searches_used: number; exhausted_at: string | null }[]).find((r) => r.model === name);
      const tokens = Number(row?.tokens_used ?? 0);
      const note = row?.exhausted_at ? " (free quota used up)" : tokens >= DEFAULT_MAX_TOKENS ? " (at the limit)" : "";
      (note ? warn : ok)(`${name}: ${tokens.toLocaleString("en-US")} tokens, ${row?.searches_used ?? 0} searches${note}`);
    }
  }
}

console.log("\nAnonymous access (publishable key, must be blocked)");
const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, publishableKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
for (const [name, call, migration] of [
  ...[...DATABASE_TABLES, "db_investor_checks"].map((table) => [table, () => anon.from(table).select("id").limit(1), DATABASE_MIGRATION] as const),
  ...["db_records", "db_saved_menus", "db_ai_usage"].map((table) => [table, () => anon.from(table).select("*").limit(1), DASHBOARD_MIGRATION] as const),
  ...DASHBOARD_VIEWS.map((view) => [`${view} (dashboard)`, () => anon.from(view).select("name, search_text").limit(1), DASHBOARD_MIGRATION] as const),
  ["db_enrichment", () => anon.from("db_enrichment").select("id").limit(1), ENRICHMENT_MIGRATION],
  ["db_view_enrichment (dashboard)", () => anon.from("db_view_enrichment").select("name, search_text").limit(1), ENRICHMENT_MIGRATION],
  ["db_enrichment_menus", () => anon.rpc("db_enrichment_menus"), ENRICHMENT_MIGRATION],
  ["db_tab_counts", () => anon.rpc("db_tab_counts"), DASHBOARD_MIGRATION],
  ["refresh_database_menus", () => anon.rpc("refresh_database_menus"), DASHBOARD_MIGRATION],
  ["save_ai_usage", () => anon.rpc("save_ai_usage", { model_name: "check", tokens: 0, searches: 0, exhausted: false }), DASHBOARD_MIGRATION],
] as const) {
  // Not for anonymous visitors, so "permission denied" also shows that it exists.
  const { error } = await call();
  if (error?.code === "42501") ok(`${name} exists and is blocked`);
  else if (error) fail(`${name}: ${error.message || error.code}. Run migration ${migration}.`);
  else fail(`${name} is open to anonymous visitors; run migration ${migration} again`);
}
for (const table of TABLES) {
  const { data, error, status } = await anon.from(table).select("created_at").limit(1);
  if (error) {
    if (error.code === "42501" || status === 401 || status === 403) ok(`${table} blocked`);
    else oldProblem(table, error);
  } else if (data.length > 0) {
    fail(`${table} is readable without a login; run the row level security migration`);
  } else {
    ok(`${table} returns no rows`);
  }
}

{
  // This older view is for logged-in users only, so "permission denied" also shows it exists.
  const { error } = await anon.from("investor_search").select("id").limit(1);
  if (error?.code === "42501") ok("investor_search exists and is blocked");
  else if (error) oldProblem("investor_search", error, "20261227000100");
  else fail("investor_search is readable without a login; run migration 20261227000100 again");
}

for (const table of MASTER_TABLES) {
  const { error } = await anon.from(table).select("id").limit(1);
  if (error?.code === "42501") ok(`${table} blocked`);
  else if (error) oldProblem(table, error, "20261229000100");
  else fail(`${table} is open to anonymous visitors; run migration 20261229000100 again`);
}
for (const table of ["all_investor_facts", "master_saved_menus"]) {
  const { error } = await anon.from(table).select("*").limit(1);
  if (error?.code === "42501") ok(`${table} blocked`);
  else if (error) oldProblem(table, error, FACTS_MIGRATION);
  else fail(`${table} is open to anonymous visitors; run migration ${FACTS_MIGRATION} again`);
}
for (const [name, call] of [
  // A missing column is reported before the missing permission, so this also shows the views are the newest ones.
  ["master_investor_list", () => anon.from("master_investor_list").select("ai, requirements").limit(1)],
  ["master_all with the investor filters", () => anon.from("master_all").select("ai, requirements, stage_list").limit(1)],
  ["master_investor_menus", () => anon.rpc("master_investor_menus")],
  ["refresh_investor_facts", () => anon.rpc("refresh_investor_facts")],
] as const) {
  const { error } = await call();
  if (error?.code === "42501") ok(`${name} exists and is blocked`);
  else if (error) oldProblem(name, error, FACTS_MIGRATION);
  else fail(`${name} is open to anonymous visitors; run migration ${FACTS_MIGRATION} again`);
}
for (const name of [...MASTER_VIEWS, "master_menus", "master_all_menus"] as const) {
  const migration = name.startsWith("master_all") ? "20261229000300" : "20261229000200";
  // Logged-in users only, so "permission denied" also shows that it exists.
  const { error } = name === "master_menus" ? await anon.rpc(name, { list: "programs" }) : name === "master_all_menus" ? await anon.rpc(name) : await anon.from(name).select("name").limit(1);
  if (error?.code === "42501") ok(`${name} exists and is blocked`);
  else if (error) oldProblem(name, error, migration);
  else fail(`${name} is open to anonymous visitors; run migration ${migration} again`);
}

console.log(failed ? "\nCheck failed.\n" : "\nAll checks passed.\n");
process.exit(failed ? 1 : 0);
