// npm run collect                     full collection, saves to Supabase, resumable
// npm run collect -- --max-searches 80 stop after this many web searches (default 50)
// npm run collect -- --test            4 sample tasks, prints results, writes nothing
//
// Uses Qwen with its built-in web search (OpenAI-compatible Responses API). We do not
// crawl any website ourselves. One task at a time; each task is retried at most twice.
// Never prints keys.

import OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { askWithSearch, askWithoutSearch, createAiClient, loadAiConfig } from "./lib/collect/ai.ts";
import { dedupeInvestors, dedupeResources, mergeStartupCandidates } from "./lib/collect/dedupe.ts";
import { parseItemsJson } from "./lib/collect/json.ts";
import { estimateCost, PRICES } from "./lib/collect/pricing.ts";
import { buildFixPrompt, buildTaskPrompt } from "./lib/collect/prompts.ts";
import { buildSourceSet } from "./lib/collect/sources.ts";
import {
  emptySaveCounts,
  loadTasks,
  saveInvestor,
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

function parseArgs(argv: string[]): { test: boolean; maxSearches: number } {
  let test = false;
  let maxSearches = DEFAULT_MAX_SEARCHES;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--test") test = true;
    else if (arg === "--max-searches" || arg.startsWith("--max-searches=")) {
      const value = arg.includes("=") ? arg.split("=")[1] : argv[++i];
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1) fail(`--max-searches needs a whole number of 1 or more, got "${value ?? ""}"`);
      maxSearches = n;
    } else fail(`unknown option "${arg}". Use --test and/or --max-searches N.`);
  }
  return { test, maxSearches };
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

interface TaskUsage {
  searches: number;
  tokens: number;
}

type Checked =
  | { kind: "startups"; items: StartupCandidate[] }
  | { kind: "investors"; items: InvestorCandidate[] }
  | { kind: "resources"; items: ResourceCandidate[] };

interface TaskResult {
  checked: Checked;
  returned: number;
  rejected: Map<string, number>;
  sourceCount: number;
  model: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (error: unknown) => redactSecrets(error instanceof Error ? error.message : String(error));

// --- One task --------------------------------------------------------------

function checkItems(task: Task, items: unknown[], ctx: ValidationContext): Omit<TaskResult, "sourceCount" | "model"> {
  const rejected = new Map<string, number>();
  const keep = <T>(results: Validation<T>[]): T[] => {
    const kept: T[] = [];
    for (const r of results) {
      if (r.ok) {
        kept.push(r.value);
        for (const w of r.warnings) bump(warningCounts, w);
      } else {
        bump(rejected, r.reason);
        bump(rejectedReasons, r.reason);
      }
    }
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
  return { checked, returned: items.length, rejected };
}

async function runTask(
  client: OpenAI,
  models: string[],
  task: Task,
  lookback: Lookback,
  maxSearches: number,
  usage: TaskUsage,
): Promise<TaskResult> {
  const prompt = buildTaskPrompt(task, lookback);
  let lastError = "";
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (totals.searches >= maxSearches) throw new SearchLimitReached();
    const model = models[attempt % models.length];
    if (attempt > 0) console.log(`  retry ${attempt} of ${MAX_RETRIES} (model ${model})`);
    try {
      const answer = await askWithSearch(client, model, prompt);
      totals.searchCalls++;
      totals.searches += answer.searches;
      totals.inputTokens += answer.tokens.input;
      totals.outputTokens += answer.tokens.output;
      totals.totalTokens += answer.tokens.total;
      usage.searches += answer.searches;
      usage.tokens += answer.tokens.total;

      let parsed = parseItemsJson(answer.text);
      if (!parsed.ok) {
        console.log(`  answer was not valid JSON (${parsed.error}); one follow-up call without search to fix it`);
        const fixed = await askWithoutSearch(client, model, buildFixPrompt(task.kind, answer.text));
        totals.fixCalls++;
        totals.inputTokens += fixed.tokens.input;
        totals.outputTokens += fixed.tokens.output;
        totals.totalTokens += fixed.tokens.total;
        usage.tokens += fixed.tokens.total;
        parsed = parseItemsJson(fixed.text);
        if (!parsed.ok) throw new Error(`still not valid JSON after one fix: ${parsed.error}`);
      }

      const ctx: ValidationContext = {
        sources: buildSourceSet(answer.sources),
        lookback: { from: lookback.from, to: lookback.to },
        country: task.country,
      };
      return { ...checkItems(task, parsed.items, ctx), sourceCount: answer.sources.length, model };
    } catch (error) {
      if (error instanceof SearchLimitReached) throw error;
      lastError = errorText(error);
      console.log(`  attempt ${attempt + 1} failed: ${lastError}`);
      if (attempt < MAX_RETRIES) await sleep(5_000 * (attempt + 1));
    }
  }
  throw new Error(lastError || "task failed");
}

// --- Printing --------------------------------------------------------------

const orDash = (v: string | null | undefined) => v ?? "-";

function printChecked(checked: Checked): void {
  if (checked.items.length === 0) {
    console.log("  (no items kept)");
    return;
  }
  if (checked.kind === "startups") {
    for (const r of mergeStartupCandidates(checked.items)) {
      const amount = r.amount === null ? "amount not stated" : `${r.amount.toLocaleString("en-US")} ${r.currency}`;
      const investors = r.investors.length ? r.investors.map((i) => i.name).join(", ") : "-";
      console.log(`  - ${r.startup.name} | ${r.stage} | ${amount} | announced ${r.announcedAt} | ${orDash(r.startup.city)}`);
      console.log(`      ${orDash(r.startup.description)}`);
      console.log(`      website: ${orDash(r.startup.website)} | investors: ${investors}`);
      for (const url of r.sourceUrls) console.log(`      source: ${url}`);
    }
  } else if (checked.kind === "investors") {
    for (const i of dedupeInvestors(checked.items)) {
      console.log(`  - ${i.name} (${i.type}, ${orDash(i.country)}) | stages: ${i.stages?.join(", ") ?? "-"} | focus: ${i.focus?.join(", ") ?? "-"}`);
      console.log(`      website: ${orDash(i.website)}`);
      console.log(`      source: ${i.sourceUrl}`);
    }
  } else {
    for (const r of dedupeResources(checked.items)) {
      const equity = r.takesEquity === null ? "not stated" : r.takesEquity ? "yes" : "no";
      console.log(`  - [${r.type}] ${r.name} | ${orDash(r.provider)} | ${r.country ?? "global"} | amount: ${orDash(r.amountText)} | takes equity: ${equity} | deadline: ${orDash(r.deadline)}`);
      console.log(`      url: ${orDash(r.url)}`);
      console.log(`      source: ${r.sourceUrl}`);
    }
  }
}

async function saveChecked(db: SupabaseClient, checked: Checked, counts: SaveCounts): Promise<void> {
  if (checked.kind === "startups") for (const c of checked.items) await saveStartupRound(db, c, counts);
  else if (checked.kind === "investors") for (const c of checked.items) await saveInvestor(db, c, counts);
  else for (const c of checked.items) await saveResource(db, c, counts);
}

function printSummary(
  args: { test: boolean; maxSearches: number },
  stats: { done: number; failed: number; skipped: number; notStarted: number },
  counts: SaveCounts,
): void {
  const cost = estimateCost(totals.searches, totals.inputTokens, totals.outputTokens);
  const totalRejected = [...rejectedReasons.values()].reduce((a, b) => a + b, 0);

  console.log("\n=== Summary ===");
  console.log(`Tasks:     ${stats.done} done, ${stats.failed} failed, ${stats.skipped} skipped (already done), ${stats.notStarted} not started`);
  console.log(`Searches:  ${totals.searches} (limit ${args.maxSearches}) in ${totals.searchCalls} search calls, plus ${totals.fixCalls} format-fix calls`);
  console.log(`Tokens:    ${totals.totalTokens.toLocaleString("en-US")} (input ${totals.inputTokens.toLocaleString("en-US")}, output ${totals.outputTokens.toLocaleString("en-US")})`);
  console.log(
    `Est. cost: $${cost.searchCost.toFixed(4)} for searches (at $${PRICES.perThousandSearches} per 1,000)` +
      (cost.tokenCost === null
        ? "; token cost not included (set token prices in scripts/lib/collect/pricing.ts)"
        : ` + $${cost.tokenCost.toFixed(4)} for tokens = $${(cost.searchCost + cost.tokenCost).toFixed(4)}`),
  );
  console.log(`Rejected:  ${totalRejected} item(s)`);
  for (const [reason, n] of [...rejectedReasons].sort((a, b) => b[1] - a[1])) console.log(`  ${n}  ${reason}`);
  if (warningCounts.size > 0) {
    console.log("Changed on keep:");
    for (const [w, n] of warningCounts) console.log(`  ${n}  ${w}`);
  }
  if (args.test) {
    console.log("Test mode: nothing was written to the database.");
  } else {
    console.log(
      `Saved:     rounds ${counts.roundsCreated} new, ${counts.roundsMerged} merged into existing; startups ${counts.startupsCreated} new; ` +
        `investors ${counts.investorsCreated} new, ${counts.investorsUpdated} filled in; ` +
        `resources ${counts.resourcesCreated} new, ${counts.resourcesUpdated} filled in, ${counts.resourcesUnchanged} already known. All unverified.`,
    );
  }
}

// --- Main ------------------------------------------------------------------

const args = parseArgs(process.argv.slice(2));
loadLocalEnv();

const missing = missingVars(args.test ? AI_VARS : [...AI_VARS, ...DB_VARS]);
if (missing.length > 0) fail(`missing environment variable(s): ${missing.join(", ")}. Set them in .env.local.`);

const aiConfig = loadAiConfig();
const client = createAiClient(aiConfig);
const today = new Date();
const lookback = lookbackPeriod(today);
const tasks = args.test ? buildTestTasks(today) : buildTasks(today);
const db = args.test ? null : createScriptClient();

console.log(`Collect${args.test ? " (TEST: prints results, writes nothing)" : ""}`);
console.log(`Lookback:  ${lookback.from} to ${lookback.to}`);
console.log(`Models:    ${aiConfig.models.join(", ")}`);
console.log(`Tasks:     ${tasks.length}, search limit ${args.maxSearches}\n`);

let taskRows = new Map<string, TaskRow>();
if (db) {
  try {
    taskRows = await loadTasks(db);
  } catch (error) {
    fail(`${errorText(error)}. Did you run the latest migration?`);
  }
}

const stats = { done: 0, failed: 0, skipped: 0, notStarted: 0 };
const counts = emptySaveCounts();
let stopReason: string | null = null;

for (const [i, task] of tasks.entries()) {
  const previous = taskRows.get(task.key);
  if (previous?.status === "done") {
    stats.skipped++;
    continue;
  }
  if (totals.searches >= args.maxSearches) {
    stopReason = `search limit of ${args.maxSearches} reached`;
    stats.notStarted = tasks.length - i - countDoneAfter(i);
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
    const result = await runTask(client, aiConfig.models, task, lookback, args.maxSearches, usage);
    const rejected = [...result.rejected].map(([r, n]) => `${n} ${r}`).join("; ");
    console.log(
      `  model ${result.model} | searches ${usage.searches} | sources ${result.sourceCount} | items returned ${result.returned}, ` +
        `kept ${result.checked.items.length}, rejected ${result.returned - result.checked.items.length}${rejected ? ` (${rejected})` : ""}`,
    );
    if (result.sourceCount === 0) console.log("  note: the answer listed no search sources, so no item could be kept");
    if (db) {
      await saveChecked(db, result.checked, counts);
      await saveTask(db, row("done", null));
    } else {
      printChecked(result.checked);
    }
    stats.done++;
  } catch (error) {
    if (error instanceof SearchLimitReached) {
      if (db) await saveTask(db, row("pending", "stopped at the search limit; will run next time"));
      stopReason = `search limit of ${args.maxSearches} reached`;
      stats.notStarted = tasks.length - i - countDoneAfter(i);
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

function countDoneAfter(index: number): number {
  return tasks.slice(index).filter((t) => taskRows.get(t.key)?.status === "done").length;
}

if (stopReason) console.log(`\nSTOPPED: ${stopReason}. Run again (optionally with a higher --max-searches) to continue.`);
printSummary(args, stats, counts);
process.exit(stats.failed > 0 ? 1 : 0);
