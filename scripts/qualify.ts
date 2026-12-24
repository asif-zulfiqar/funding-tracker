// npm run qualify                                  qualify investors with early deals, most deals first
// npm run qualify -- --countries PK,AE,QA,SA       only investors based in, or investing in, these countries
// npm run qualify -- --limit 10                    at most this many investors this run
// npm run qualify -- --max-tokens 500000           token limit per model, across runs (default 900000)
//
// Goal: investors who back AI startups at pre-seed or seed, invest in B2B, and are not limited
// to one state, country or region. For each investor with early_deal_count > 0 and
// fit_status "unchecked" (people and investors without a website are skipped and counted):
// the same website rules as npm run verify, at most 3 pages (home, thesis/about/FAQ,
// apply/pitch) and 12,000 characters; Qwen with search OFF answers with quotes that code
// checks; code decides fit, not_fit or review. Saves after each investor; resumes by itself.
// With CI=true only counts are printed, never names or data.

import type { CountryCode } from "../shared/constants.ts";
import { loadAiConfig, type AiConfig } from "./lib/collect/ai.ts";
import { FREE_SEARCH_CUTOFF, isPastFreeCutoff } from "./lib/collect/guards.ts";
import { ModelRunner, ModelsUsedUp } from "./lib/collect/model-runner.ts";
import { parseCountries } from "./lib/collect/tasks.ts";
import { DEFAULT_MAX_TOKENS } from "./lib/collect/usage.ts";
import { isCi } from "./lib/ci.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "./lib/env.ts";
import { qualifyFirm } from "./lib/qualify/qualify-firm.ts";
import { loadQualifyCandidates, saveFit } from "./lib/qualify/store.ts";
import { createScriptClient } from "./lib/supabase.ts";
import { createFetcher } from "./lib/verify/fetcher.ts";
import { matchesCountries } from "./lib/verify/vc-firms.ts";

const MAX_RETRIES = 2;
const PROGRESS_EVERY = 25;
const VARS = ["AI_API_KEY", "AI_BASE_URL", "AI_MODELS", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"] as const;

interface Args {
  countries: CountryCode[] | null;
  limit: number | null;
  maxTokens: number;
}

const errorText = (error: unknown) => redactSecrets(error instanceof Error ? error.message : String(error));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const fmt = (n: number) => n.toLocaleString("en-US");

function parseArgs(argv: string[]): Args {
  const args: Args = { countries: null, limit: null, maxTokens: DEFAULT_MAX_TOKENS };
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].split("=", 2);
    const value = () => inline ?? argv[++i] ?? "";
    if (name === "--countries") args.countries = parseCountries(value());
    else if (name === "--limit" || name === "--max-tokens") {
      const raw = value();
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1) throw new Error(`${name} needs a whole number of 1 or more, got "${raw}"`);
      if (name === "--limit") args.limit = n;
      else args.maxTokens = n;
    } else throw new Error(`unknown option "${argv[i]}". Use --countries, --limit N and/or --max-tokens N.`);
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const ci = isCi();
  if (isPastFreeCutoff(new Date())) {
    throw new Error(`refusing to run: free use ends 10 January 2027 (UTC+8); scripts stop from ${FREE_SEARCH_CUTOFF.toISOString()}.`);
  }
  loadLocalEnv();
  const missing = missingVars(VARS);
  if (missing.length > 0) throw new Error(`missing environment variable(s): ${missing.join(", ")}`);

  let aiConfig: AiConfig;
  try {
    aiConfig = loadAiConfig();
  } catch (error) {
    throw new Error(errorText(error));
  }
  const db = createScriptClient();
  const { runner } = await ModelRunner.create({ config: aiConfig, maxTokens: args.maxTokens, readDb: db, testMode: false });

  const all = (await loadQualifyCandidates(db)).filter((f) => matchesCountries(f, args.countries));
  const people = all.filter((f) => f.type === "angel");
  const noWebsite = all.filter((f) => f.type !== "angel" && !f.website);
  const ready = all.filter((f) => f.type !== "angel" && f.website);
  const firms = args.limit !== null ? ready.slice(0, args.limit) : ready;

  console.log("Qualify early-stage investors on their own websites (AI search off)");
  console.log(`Countries:  ${args.countries?.join(", ") ?? "all"} (based in or investing in)`);
  console.log(`Unchecked:  ${all.length} with early deals`);
  console.log(`Skipped:    ${people.length} people, ${noWebsite.length} without a website`);
  console.log(`To check:   ${firms.length} now${firms.length < ready.length ? ` (${ready.length} in all)` : ""}`);
  console.log(`Limit:      ${fmt(args.maxTokens)} tokens per model`);
  console.log("Models (use so far, all runs):");
  runner.printUsage();
  console.log("");

  const fetcher = createFetcher();
  const ask = async (prompt: string): Promise<string> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return (await runner.call(prompt, false)).answer.text;
      } catch (error) {
        if (error instanceof ModelsUsedUp || attempt >= MAX_RETRIES) throw error;
        console.log(`    AI call failed (${errorText(error)}); retry ${attempt + 1} of ${MAX_RETRIES}`);
        await sleep(5_000 * (attempt + 1));
      }
    }
  };

  const counts = { fit: 0, not_fit: 0, review: 0, failed: 0 };
  let stopReason: string | null = null;
  for (const [i, firm] of firms.entries()) {
    if (!runner.hasModel()) {
      stopReason = new ModelsUsedUp().message;
      break;
    }
    try {
      const result = await qualifyFirm({ id: firm.id, name: firm.name, website: firm.website as string, early_deal_count: firm.early_deal_count }, { fetcher, ask });
      await saveFit(db, firm.id, result);
      counts[result.status]++;
      if (!ci) console.log(`[${i + 1}/${firms.length}] ${firm.name} ${firm.website}: ${result.status}, ${result.reason}`);
    } catch (error) {
      if (error instanceof ModelsUsedUp) {
        stopReason = error.message;
        break;
      }
      counts.failed++;
      if (!ci) console.log(`[${i + 1}/${firms.length}] ${firm.name}: left unchecked, error: ${errorText(error)}`);
    }
    if (ci && ((i + 1) % PROGRESS_EVERY === 0 || i + 1 === firms.length)) {
      console.log(`  ${i + 1}/${firms.length} checked: fit ${counts.fit}, review ${counts.review}, not fit ${counts.not_fit}, errors ${counts.failed}`);
    }
  }

  console.log("");
  if (stopReason) console.log(`Stopped: ${stopReason}. The rest stay unchecked; run again later.`);
  console.log(`Fit:            ${counts.fit}`);
  console.log(`Review:         ${counts.review}`);
  console.log(`Not fit:        ${counts.not_fit}`);
  console.log(`Left unchecked: ${counts.failed}${counts.failed ? " (errors)" : ""}`);
  console.log(`Web requests:   ${fetcher.requestCount} (robots.txt, terms and investor pages)`);
  console.log(`AI:             ${runner.totals.plainCalls} call(s) without search, ${fmt(runner.totals.totalTokens)} tokens`);
  console.log("Models (use so far, all runs):");
  runner.printUsage();
  if (!ci) console.log("\nNext: npm run export:fit");
}

main().catch((err: unknown) => {
  console.error(`qualify failed: ${errorText(err)}`);
  process.exitCode = 1;
});
