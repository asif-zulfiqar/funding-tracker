// npm run verify                                  check every unchecked VC firm on its own website
// npm run verify -- --countries PK,AE,QA,SA       only firms based in, or investing in, these countries
// npm run verify -- --max-searches 20             website searches allowed this run (default 50)
// npm run verify -- --max-tokens 500000           token limit per model, across runs (default 900000)
// npm run verify -- --limit 10                    check at most this many firms this run
//
// For each firm: robots.txt first, then at most 4 of its own pages (home, about, portfolio,
// contact) plus its terms page if linked, one request at a time, 2 s apart, 20 s timeout.
// Qwen reads the text with search off; every answer needs a quote found in the fetched text.
// A missing website costs one free search (strategy "max"). Results stay unverified; a
// firm is "confirmed" only when all four checks pass. Resumes by itself: only firms with
// check_status "unchecked" are taken. Never opens LinkedIn, Crunchbase or news sites.

import type { CountryCode } from "../shared/constants.ts";
import { loadAiConfig, type AiConfig } from "../shared/lib/collect/ai.ts";
import { FREE_SEARCH_CUTOFF, isPastFreeCutoff } from "../shared/lib/collect/guards.ts";
import { ModelRunner, ModelsUsedUp } from "../shared/lib/collect/model-runner.ts";
import { parseCountries } from "./lib/collect/tasks.ts";
import { DEFAULT_MAX_TOKENS } from "../shared/lib/collect/usage.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";
import { createFetcher } from "../shared/lib/verify/fetcher.ts";
import { loadUncheckedFirms, saveCheck } from "./lib/verify/store.ts";
import { matchesCountries } from "../shared/lib/verify/vc-firms.ts";
import { verifyFirm, type AskResult } from "../shared/lib/verify/verify-firm.ts";

const MAX_RETRIES = 2;
const DEFAULT_MAX_SEARCHES = 50;
const VARS = ["AI_API_KEY", "AI_BASE_URL", "AI_MODELS", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"] as const;

interface Args {
  countries: CountryCode[] | null;
  maxSearches: number;
  maxTokens: number;
  limit: number | null;
}

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

const errorText = (error: unknown) => redactSecrets(error instanceof Error ? error.message : String(error));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const fmt = (n: number) => n.toLocaleString("en-US");

function parseArgs(argv: string[]): Args {
  const args: Args = { countries: null, maxSearches: DEFAULT_MAX_SEARCHES, maxTokens: DEFAULT_MAX_TOKENS, limit: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const [name, inline] = arg.split("=", 2);
    const value = () => inline ?? argv[++i] ?? "";
    try {
      if (name === "--countries") args.countries = parseCountries(value());
      else if (name === "--max-searches" || name === "--max-tokens" || name === "--limit") {
        const raw = value();
        const n = Number(raw);
        const min = name === "--max-searches" ? 0 : 1;
        if (!Number.isInteger(n) || n < min) throw new Error(`${name} needs a whole number of ${min} or more, got "${raw}"`);
        if (name === "--max-searches") args.maxSearches = n;
        else if (name === "--max-tokens") args.maxTokens = n;
        else args.limit = n;
      } else throw new Error(`unknown option "${arg}". Use --countries, --max-searches N, --max-tokens N and/or --limit N.`);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  }
  return args;
}

// --- Main ------------------------------------------------------------------

const args = parseArgs(process.argv.slice(2));
if (isPastFreeCutoff(new Date())) {
  fail(`refusing to run: free search ends 10 January 2027 (UTC+8); scripts stop from ${FREE_SEARCH_CUTOFF.toISOString()}.`);
}

loadLocalEnv();
const missing = missingVars(VARS);
if (missing.length > 0) fail(`missing environment variable(s): ${missing.join(", ")}. Set them in .env.local.`);

let aiConfig: AiConfig;
try {
  aiConfig = loadAiConfig();
} catch (error) {
  fail(errorText(error));
}

const db = createScriptClient();
let runner: ModelRunner;
try {
  runner = (await ModelRunner.create({ config: aiConfig, maxTokens: args.maxTokens, readDb: db, testMode: false })).runner;
} catch (error) {
  fail(`${errorText(error)}. Run migration 20261230000300_database_views.sql.`);
}

let firms;
try {
  firms = (await loadUncheckedFirms(db)).filter((f) => matchesCountries(f, args.countries));
} catch (error) {
  fail(`${errorText(error)}. Run migration 20261224000200_investor_checks.sql.`);
}
const total = firms.length;
if (args.limit !== null) firms = firms.slice(0, args.limit);

console.log("Verify VC firms on their own websites");
console.log(`Countries: ${args.countries?.join(", ") ?? "all"} (based in or investing in)`);
console.log(`Firms:     ${firms.length} to check now, ${total} unchecked in all`);
console.log(`Limits:    ${args.maxSearches} website searches, ${fmt(args.maxTokens)} tokens per model`);
console.log("Models (use so far, all runs):");
runner.printUsage();
console.log("");

let searches = 0;
const fetcher = createFetcher();
const ask = async (prompt: string, search: boolean): Promise<AskResult> => {
  for (let attempt = 0; ; attempt++) {
    try {
      const { answer } = await runner.call(prompt, search);
      if (search) searches += answer.searches;
      return { text: answer.text, sources: answer.sources.map((s) => s.url), searches: answer.searches };
    } catch (error) {
      if (error instanceof ModelsUsedUp || attempt >= MAX_RETRIES) throw error;
      console.log(`    AI call failed (${errorText(error)}); retry ${attempt + 1} of ${MAX_RETRIES}`);
      await sleep(5_000 * (attempt + 1));
    }
  }
};

const counts = { confirmed: 0, needs_review: 0, skipped: 0, failed: 0 };
let stopReason: string | null = null;

for (const [i, firm] of firms.entries()) {
  if (!runner.hasModel()) {
    stopReason = new ModelsUsedUp().message;
    break;
  }
  console.log(`[${i + 1}/${firms.length}] ${firm.name} (${firm.country ?? "?"})${firm.website ? ` ${firm.website}` : ""}`);
  try {
    const result = await verifyFirm(firm, { fetcher, ask, canSearch: () => searches < args.maxSearches });
    if (result.outcome === "skipped") {
      counts.skipped++;
      console.log(`    left unchecked: ${result.reason}`);
      continue;
    }
    await saveCheck(db, firm.id, result);
    counts[result.status]++;
    const pages = result.evidence.pages.filter((p) => p.used).length;
    console.log(`    ${result.status}: ${result.reason} (${pages} page(s) read)`);
    if (result.evidence.dropped.length > 0) {
      console.log(`    answers dropped: ${result.evidence.dropped.map((d) => `${d.field} (${d.reason})`).join(", ")}`);
    }
  } catch (error) {
    if (error instanceof ModelsUsedUp) {
      stopReason = error.message;
      break;
    }
    counts.failed++;
    console.log(`    left unchecked, error: ${errorText(error)}`);
  }
}

console.log("");
if (stopReason) console.log(`Stopped: ${stopReason}. The rest stay unchecked; run again later.`);
console.log(`Confirmed:      ${counts.confirmed}`);
console.log(`Needs review:   ${counts.needs_review}`);
console.log(`Left unchecked: ${counts.skipped + counts.failed}${counts.failed ? ` (${counts.failed} with errors)` : ""}`);
console.log(`Web requests:   ${fetcher.requestCount} (robots.txt and firm pages)`);
console.log(`AI:             ${runner.totals.searchCalls} search call(s), ${runner.totals.plainCalls} call(s) without search, ${fmt(runner.totals.totalTokens)} tokens`);
console.log("Models (use so far, all runs):");
runner.printUsage();
console.log("\nNext: npm run export:vc");
