// npm run collect                        full collection, saves to Supabase, resumable
// npm run collect -- --max-searches 80    stop after this many searches (default 50)
// npm run collect -- --max-tokens 500000  token limit per model, across runs (default 900000)
// npm run collect -- --test               4 sample tasks, prints results, writes nothing to the database
//
// Qwen through the native DashScope API with enable_search (strategy "max"), which is free
// until 10 January 2027 (UTC+8). We never use the paid agent strategies or web_search tool,
// and we do not crawl any website ourselves. One task at a time, at most 2 retries,
// at most 1 call per second. Never prints keys.

import type { SupabaseClient } from "@supabase/supabase-js";
import { askModel, loadAiConfig, type AiAnswer, type AiConfig } from "./lib/collect/ai.ts";
import { isFreeTierOnly, resolveModel } from "./lib/collect/dashscope.ts";
import { dedupeInvestors, dedupeResources, mergeStartupCandidates } from "./lib/collect/dedupe.ts";
import { FREE_SEARCH_CUTOFF, isPastFreeCutoff } from "./lib/collect/guards.ts";
import { isPlainObject, parseItemsJson } from "./lib/collect/json.ts";
import { estimateCost } from "./lib/collect/pricing.ts";
import { buildFixPrompt, buildTaskPrompt } from "./lib/collect/prompts.ts";
import { buildSourceSet } from "./lib/collect/sources.ts";
import {
  emptySaveCounts,
  loadModelUsage,
  loadTasks,
  saveInvestor,
  saveModelUsage,
  saveResource,
  saveStartupRound,
  saveTask,
  type SaveCounts,
  type TaskRow,
} from "./lib/collect/store.ts";
import {
  buildTasks,
  buildTestTasks,
  lookbackPeriod,
  RESOURCE_TYPES_BY_KIND,
  type Lookback,
  type Task,
} from "./lib/collect/tasks.ts";
import {
  combineUsage,
  DEFAULT_MAX_TOKENS,
  emptyUsage,
  loadUsageFile,
  modelBlockReason,
  pickModel,
  saveUsageFile,
  TEST_USAGE_FILE,
  type ModelUsage,
} from "./lib/collect/usage.ts";
import {
  validateInvestor,
  validateResource,
  validateStartup,
  type InvestorCandidate,
  type ResourceCandidate,
  type StartupCandidate,
  type Validation,
  type ValidationContext,
} from "./lib/collect/validate.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "./lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";

const MAX_RETRIES = 2;
const DEFAULT_MAX_SEARCHES = 50;
const AI_VARS = ["AI_API_KEY", "AI_BASE_URL", "AI_MODELS"] as const;
const DB_VARS = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"] as const;

// --- Arguments -------------------------------------------------------------

interface Args {
  test: boolean;
  maxSearches: number;
  maxTokens: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { test: false, maxSearches: DEFAULT_MAX_SEARCHES, maxTokens: DEFAULT_MAX_TOKENS };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const [name, inline] = arg.split("=", 2);
    if (arg === "--test") args.test = true;
    else if (name === "--max-searches" || name === "--max-tokens") {
      const value = inline ?? argv[++i];
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1) fail(`${name} needs a whole number of 1 or more, got "${value ?? ""}"`);
      if (name === "--max-searches") args.maxSearches = n;
      else args.maxTokens = n;
    } else fail(`unknown option "${arg}". Use --test, --max-searches N and/or --max-tokens N.`);
  }
  return args;
}

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

// --- Run state -------------------------------------------------------------

const totals = { searches: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, searchCalls: 0, fixCalls: 0 };
const rejectedReasons = new Map<string, number>();
const warningCounts = new Map<string, number>();
const bump = (map: Map<string, number>, key: string, by = 1) => map.set(key, (map.get(key) ?? 0) + by);

class SearchLimitReached extends Error {}
class ModelsUsedUp extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (error: unknown) => redactSecrets(error instanceof Error ? error.message : String(error));

// Per-model use: the database (full runs) plus the local test file (--test runs). The
// limit counts both; each run adds only to its own store.
let db: SupabaseClient | null = null;
let dbUsage = new Map<string, ModelUsage>();
let fileUsage = new Map<string, ModelUsage>();
let testMode = false;
const modelKey = (entry: string) => resolveModel(entry).model;
const usageOf = (entry: string) => combineUsage(dbUsage.get(modelKey(entry)), fileUsage.get(modelKey(entry)));

async function recordUsage(entry: string, tokens: number, searches: number, exhausted = false): Promise<void> {
  const key = modelKey(entry);
  const store = testMode ? fileUsage : dbUsage;
  const current = store.get(key) ?? emptyUsage();
  const next = {
    tokens: current.tokens + tokens,
    searches: current.searches + searches,
    exhausted: current.exhausted || exhausted,
  };
  store.set(key, next);
  if (testMode) await saveUsageFile(fileUsage);
  else if (db) await saveModelUsage(db, key, next);
}

// --- One call, with model switching ------------------------------------------

/** Calls the first usable model; on AllocationQuota.FreeTierOnly marks it used up and moves on. */
async function callModel(
  config: AiConfig,
  maxTokens: number,
  prompt: string,
  search: boolean,
): Promise<{ answer: AiAnswer; model: string }> {
  for (;;) {
    const entry = pickModel(config.models, usageOf, maxTokens);
    if (!entry) throw new ModelsUsedUp();
    try {
      const answer = await askModel(config, entry, prompt, search);
      await recordUsage(entry, answer.tokens.total, answer.searches);
      totals.inputTokens += answer.tokens.input;
      totals.outputTokens += answer.tokens.output;
      totals.totalTokens += answer.tokens.total;
      totals.searches += answer.searches;
      if (search) totals.searchCalls++;
      else totals.fixCalls++;
      return { answer, model: entry };
    } catch (error) {
      if (!isFreeTierOnly(error)) throw error;
      console.log(`  ${entry}: free quota used up (AllocationQuota.FreeTierOnly); moving to the next model`);
      await recordUsage(entry, 0, 0, true);
    }
  }
}

// --- One task --------------------------------------------------------------

type Checked =
  | { kind: "startups"; items: StartupCandidate[] }
  | { kind: "investors"; items: InvestorCandidate[] }
  | { kind: "resources"; items: ResourceCandidate[] };

interface Rejection {
  label: string;
  reason: string;
  sourceUrl: string | null;
}

interface TaskResult {
  checked: Checked;
  returned: number;
  rejections: Rejection[];
  searchResults: string[];
  models: string[];
}

interface TaskUsage {
  searches: number;
  tokens: number;
}

function itemLabel(raw: unknown): Rejection {
  const r = isPlainObject(raw) ? raw : {};
  const name = [r.startup_name, r.name].find((v) => typeof v === "string" && v.trim());
  return {
    label: typeof name === "string" ? name.trim() : "(no name)",
    reason: "",
    sourceUrl: typeof r.source_url === "string" ? r.source_url : null,
  };
}

function checkItems(task: Task, items: unknown[], ctx: ValidationContext): Pick<TaskResult, "checked" | "returned" | "rejections"> {
  const rejections: Rejection[] = [];
  const keep = <T>(results: Validation<T>[]): T[] => {
    const kept: T[] = [];
    results.forEach((r, i) => {
      if (r.ok) {
        kept.push(r.value);
        for (const w of r.warnings) bump(warningCounts, w);
      } else {
        rejections.push({ ...itemLabel(items[i]), reason: r.reason });
        bump(rejectedReasons, r.reason);
      }
    });
    return kept;
  };

  let checked: Checked;
  if (task.kind === "startups") {
    const category = task.category ?? "ai";
    checked = { kind: "startups", items: keep(items.map((i) => validateStartup(i, ctx, category))) };
  } else if (task.kind === "vc_firms" || task.kind === "angels") {
    const type = task.kind === "vc_firms" ? "vc" : "angel";
    checked = { kind: "investors", items: keep(items.map((i) => validateInvestor(i, ctx, type))) };
  } else {
    const allowed = RESOURCE_TYPES_BY_KIND[task.kind] ?? [];
    checked = { kind: "resources", items: keep(items.map((i) => validateResource(i, ctx, allowed))) };
  }
  return { checked, returned: items.length, rejections };
}

async function runTask(config: AiConfig, args: Args, task: Task, lookback: Lookback, usage: TaskUsage): Promise<TaskResult> {
  const prompt = buildTaskPrompt(task, lookback);
  for (let attempt = 0; ; attempt++) {
    if (totals.searches >= args.maxSearches) throw new SearchLimitReached();
    try {
      const { answer, model } = await callModel(config, args.maxTokens, prompt, true);
      const models = [model];
      usage.searches += answer.searches;
      usage.tokens += answer.tokens.total;

      let parsed = parseItemsJson(answer.text);
      if (!parsed.ok) {
        console.log(`  answer was not valid JSON (${parsed.error}); one follow-up call without search to fix it`);
        const fix = await callModel(config, args.maxTokens, buildFixPrompt(task.kind, answer.text), false);
        models.push(fix.model);
        usage.tokens += fix.answer.tokens.total;
        parsed = parseItemsJson(fix.answer.text);
        if (!parsed.ok) throw new Error(`still not valid JSON after one fix: ${parsed.error}`);
      }

      const searchResults = answer.sources.map((s) => s.url);
      const ctx: ValidationContext = {
        sources: buildSourceSet(searchResults),
        lookback: { from: lookback.from, to: lookback.to },
        country: task.country,
      };
      return { ...checkItems(task, parsed.items, ctx), searchResults, models: [...new Set(models)] };
    } catch (error) {
      if (error instanceof SearchLimitReached || error instanceof ModelsUsedUp) throw error;
      const message = errorText(error);
      console.log(`  attempt ${attempt + 1} failed: ${message}`);
      if (attempt >= MAX_RETRIES) throw new Error(message);
      await sleep(5_000 * (attempt + 1));
      console.log(`  retry ${attempt + 1} of ${MAX_RETRIES}`);
    }
  }
}

// --- Printing --------------------------------------------------------------

const orDash = (v: string | null | undefined) => v ?? "-";
const fmt = (n: number) => n.toLocaleString("en-US");

function printTestDetails(result: TaskResult): void {
  console.log(`  search results (${result.searchResults.length}):`);
  result.searchResults.forEach((url, i) => console.log(`    ${i + 1}. ${url}`));
  if (result.rejections.length > 0) {
    console.log(`  rejected (${result.rejections.length}):`);
    for (const r of result.rejections) {
      console.log(`    - ${r.label}: ${r.reason}${r.sourceUrl ? ` (source: ${r.sourceUrl})` : ""}`);
    }
  }
  console.log(`  kept (${result.checked.items.length}):`);
  printChecked(result.checked);
}

function printChecked(checked: Checked): void {
  if (checked.items.length === 0) {
    console.log("    (none)");
    return;
  }
  if (checked.kind === "startups") {
    for (const r of mergeStartupCandidates(checked.items)) {
      const amount = r.amount === null ? "amount not stated" : `${fmt(r.amount)} ${r.currency}`;
      const investors = r.investors.length ? r.investors.map((i) => i.name).join(", ") : "-";
      const place = [r.startup.city, r.startup.country ?? "country unknown"].filter(Boolean).join(", ");
      console.log(`    - ${r.startup.name} | ${r.stage} | ${amount} | announced ${r.announcedAt} | ${place}`);
      console.log(`        ${orDash(r.startup.description)}`);
      console.log(`        website: ${orDash(r.startup.website)} | investors: ${investors}`);
      for (const url of r.sourceUrls) console.log(`        source: ${url}`);
    }
  } else if (checked.kind === "investors") {
    for (const i of dedupeInvestors(checked.items)) {
      console.log(`    - ${i.name} (${i.type}, ${orDash(i.country)}) | stages: ${i.stages?.join(", ") ?? "-"} | focus: ${i.focus?.join(", ") ?? "-"}`);
      console.log(`        website: ${orDash(i.website)}`);
      console.log(`        source: ${i.sourceUrl}`);
    }
  } else {
    for (const r of dedupeResources(checked.items)) {
      const equity = r.takesEquity === null ? "not stated" : r.takesEquity ? "yes" : "no";
      console.log(`    - [${r.type}] ${r.name} | ${orDash(r.provider)} | ${r.country ?? "global"} | amount: ${orDash(r.amountText)} | takes equity: ${equity} | deadline: ${orDash(r.deadline)}`);
      console.log(`        url: ${orDash(r.url)}`);
      console.log(`        source: ${r.sourceUrl}`);
    }
  }
}

function printModelUsage(models: readonly string[], maxTokens: number): void {
  for (const entry of models) {
    const u = usageOf(entry);
    const blocked = modelBlockReason(u, maxTokens);
    console.log(
      `  ${modelKey(entry)}: ${fmt(u.tokens)} of ${fmt(maxTokens)} tokens, ${fmt(u.searches)} searches${blocked ? ` (not usable: ${blocked})` : ""}`,
    );
  }
}

async function saveChecked(client: SupabaseClient, checked: Checked, counts: SaveCounts): Promise<void> {
  if (checked.kind === "startups") for (const c of checked.items) await saveStartupRound(client, c, counts);
  else if (checked.kind === "investors") for (const c of checked.items) await saveInvestor(client, c, counts);
  else for (const c of checked.items) await saveResource(client, c, counts);
}

// --- Main ------------------------------------------------------------------

const args = parseArgs(process.argv.slice(2));
testMode = args.test;

const now = new Date();
if (isPastFreeCutoff(now)) {
  fail(
    `refusing to run: free search ends 10 January 2027 (UTC+8) and collection stops from ` +
      `${FREE_SEARCH_CUTOFF.toISOString()} (9 January 2027, UTC+8).`,
  );
}

loadLocalEnv();
const missing = missingVars(args.test ? AI_VARS : [...AI_VARS, ...DB_VARS]);
if (missing.length > 0) fail(`missing environment variable(s): ${missing.join(", ")}. Set them in .env.local.`);

let aiConfig: AiConfig;
try {
  aiConfig = loadAiConfig();
} catch (error) {
  fail(errorText(error));
}

const lookback = lookbackPeriod(now);
const tasks = args.test ? buildTestTasks(now) : buildTasks(now);

// Usage so far: the local test file always; the database in full runs, and in --test runs
// too when Supabase is configured (read only).
fileUsage = await loadUsageFile();
const haveDb = missingVars(DB_VARS).length === 0;
if (haveDb) {
  const client = createScriptClient();
  try {
    dbUsage = await loadModelUsage(client);
  } catch (error) {
    if (!args.test) fail(`${errorText(error)}. Run migration 20261224000100_model_usage.sql.`);
    console.log(`Note: could not read model_usage (${errorText(error)}); counting only ${TEST_USAGE_FILE}.`);
  }
  if (!args.test) db = client;
}

console.log(`Collect${args.test ? " (TEST: prints results, writes nothing to the database)" : ""}`);
console.log(`Lookback:  ${lookback.from} to ${lookback.to}`);
console.log(`Search:    enable_search, strategy "max" (free until 10 January 2027, UTC+8)`);
console.log(`Tasks:     ${tasks.length}, search limit ${args.maxSearches}, token limit ${fmt(args.maxTokens)} per model`);
console.log("Models (use so far, all runs):");
printModelUsage(aiConfig.models, args.maxTokens);
console.log("");

let taskRows = new Map<string, TaskRow>();
if (db) {
  try {
    taskRows = await loadTasks(db);
  } catch (error) {
    fail(`${errorText(error)}. Did you run the latest migrations?`);
  }
}

const stats = { done: 0, failed: 0, skipped: 0, notStarted: 0 };
const counts = emptySaveCounts();
let stopReason: string | null = null;
const remainingAfter = (i: number) => tasks.slice(i).filter((t) => taskRows.get(t.key)?.status !== "done").length;

for (const [i, task] of tasks.entries()) {
  const previous = taskRows.get(task.key);
  if (previous?.status === "done") {
    stats.skipped++;
    continue;
  }
  if (totals.searches >= args.maxSearches) {
    stopReason = `search limit of ${args.maxSearches} reached`;
    stats.notStarted = remainingAfter(i);
    break;
  }
  if (!pickModel(aiConfig.models, usageOf, args.maxTokens)) {
    stopReason = "every model in AI_MODELS is used up or at --max-tokens";
    stats.notStarted = remainingAfter(i);
    break;
  }

  console.log(`[${i + 1}/${tasks.length}] ${task.label}  (${task.key})`);
  const usage: TaskUsage = { searches: 0, tokens: 0 };
  const row = (status: TaskRow["status"], error: string | null) => ({
    task_key: task.key,
    status,
    searches_used: (previous?.searches_used ?? 0) + usage.searches,
    tokens_used: (previous?.tokens_used ?? 0) + usage.tokens,
    error,
  });

  try {
    if (db) await saveTask(db, row("running", null));
    const result = await runTask(aiConfig, args, task, lookback, usage);
    const kept = result.checked.items.length;
    const reasons = new Map<string, number>();
    for (const r of result.rejections) bump(reasons, r.reason);
    const reasonText = [...reasons].map(([r, n]) => `${n} ${r}`).join("; ");
    console.log(
      `  model ${result.models.join(" + ")} | searches ${usage.searches} | search results ${result.searchResults.length} | ` +
        `items returned ${result.returned}, kept ${kept}, rejected ${result.rejections.length}${reasonText ? ` (${reasonText})` : ""}`,
    );
    if (result.searchResults.length === 0) console.log("  note: no search results came back, so no item could be kept");
    if (db) {
      await saveChecked(db, result.checked, counts);
      await saveTask(db, row("done", null));
    } else {
      printTestDetails(result);
    }
    stats.done++;
  } catch (error) {
    if (error instanceof SearchLimitReached || error instanceof ModelsUsedUp) {
      stopReason =
        error instanceof SearchLimitReached
          ? `search limit of ${args.maxSearches} reached`
          : "every model in AI_MODELS is used up or at --max-tokens";
      if (db) await saveTask(db, row("pending", `stopped: ${stopReason}; will run next time`));
      stats.notStarted = remainingAfter(i);
      break;
    }
    const message = errorText(error);
    console.log(`  FAILED: ${message}`);
    stats.failed++;
    if (db) {
      try {
        await saveTask(db, row("failed", message.slice(0, 2000)));
      } catch (saveError) {
        console.log(`  could not record the failure: ${errorText(saveError)}`);
      }
    }
  }
  console.log("");
}

// --- Summary ---------------------------------------------------------------

if (stopReason) console.log(`STOPPED cleanly: ${stopReason}. Remaining tasks stay pending; run again to continue.\n`);

const cost = estimateCost(totals.searches, totals.inputTokens, totals.outputTokens);
const totalRejected = [...rejectedReasons.values()].reduce((a, b) => a + b, 0);
console.log("=== Summary ===");
console.log(`Tasks:     ${stats.done} done, ${stats.failed} failed, ${stats.skipped} skipped (already done), ${stats.notStarted} not started`);
console.log(`Searches:  ${totals.searches} (limit ${args.maxSearches}) in ${totals.searchCalls} search calls, plus ${totals.fixCalls} format-fix calls`);
console.log(`Tokens:    ${fmt(totals.totalTokens)} this run (input ${fmt(totals.inputTokens)}, output ${fmt(totals.outputTokens)})`);
console.log(
  `Est. cost: $${cost.searchCost.toFixed(2)} for searches (enable_search "max", free until 10 January 2027 UTC+8)` +
    (cost.tokenCost === null
      ? `; tokens counted against each model's free quota (limit ${fmt(args.maxTokens)} per model). Check your bill.`
      : ` + $${cost.tokenCost.toFixed(4)} for tokens.`),
);
console.log("Models (use so far, all runs):");
printModelUsage(aiConfig.models, args.maxTokens);
console.log(`Rejected:  ${totalRejected} item(s)`);
for (const [reason, n] of [...rejectedReasons].sort((a, b) => b[1] - a[1])) console.log(`  ${n}  ${reason}`);
if (warningCounts.size > 0) {
  console.log("Changed on keep:");
  for (const [w, n] of warningCounts) console.log(`  ${n}  ${w}`);
}
if (args.test) {
  console.log(`Test mode: nothing was written to the database (token use is kept in ${TEST_USAGE_FILE}).`);
} else {
  console.log(
    `Saved:     rounds ${counts.roundsCreated} new, ${counts.roundsMerged} merged into existing; startups ${counts.startupsCreated} new; ` +
      `investors ${counts.investorsCreated} new, ${counts.investorsUpdated} filled in; ` +
      `resources ${counts.resourcesCreated} new, ${counts.resourcesUpdated} filled in, ${counts.resourcesUnchanged} already known. All unverified.`,
  );
}
process.exit(stats.failed > 0 ? 1 : 0);
