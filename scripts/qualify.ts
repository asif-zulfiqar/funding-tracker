// npm run qualify                                  qualify early-stage investors: the best ones of scan:fit first, then AI and B2B, then most early deals
// npm run qualify -- --countries PK,AE,QA,SA       only investors based in, or investing in, these countries
// npm run qualify -- --limit 10                    at most this many investors this run
// npm run qualify -- --max-tokens 500000           token limit per model, across runs (default 900000)
// npm run qualify -- --redecide                    apply the rules again to saved evidence: no web, no AI
// npm run qualify -- --recheck                     read again investors already checked, oldest check first
//
// Goal: investors who back AI startups at pre-seed or seed, invest in B2B, and are not limited
// to one state, country or region. For each investor with an early deal, or that an investor
// list (directory_data) or npm run scan:fit calls early stage, and not qualified before (people and investors without a website are skipped and counted):
// the same website rules as npm run verify, at most 3 pages (home, thesis/about/FAQ,
// apply/pitch) and 12,000 characters; Qwen with search OFF answers with quotes that code
// checks; code decides fit, likely, not_fit or review. Saves after each investor; resumes by itself.
// With CI=true only counts are printed, never names or data.

import type { CountryCode } from "../shared/constants.ts";
import { loadAiConfig, type AiConfig } from "../shared/lib/collect/ai.ts";
import { FREE_SEARCH_CUTOFF, isPastFreeCutoff } from "../shared/lib/collect/guards.ts";
import { ModelRunner, ModelsUsedUp } from "../shared/lib/collect/model-runner.ts";
import { parseCountries } from "./lib/collect/tasks.ts";
import { averageTokens, DEFAULT_MAX_TOKENS } from "../shared/lib/collect/usage.ts";
import { isCi } from "./lib/ci.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { readClaims } from "../shared/lib/directory/claims.ts";
import { readScan, redecideFit } from "../shared/lib/qualify/decide.ts";
import { qualifyFirm } from "../shared/lib/qualify/qualify-firm.ts";
import { loadQualifyCandidates, loadRedecideRows, requireFitMigrations, saveFit, saveRedecided } from "../shared/lib/qualify/store.ts";
import { createScriptClient } from "./lib/supabase.ts";
import { createFetcher } from "../shared/lib/verify/fetcher.ts";
import { matchesCountries } from "../shared/lib/verify/vc-firms.ts";

const MAX_RETRIES = 2;
const PROGRESS_EVERY = 25;
const DB_VARS = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"] as const;
const VARS = ["AI_API_KEY", "AI_BASE_URL", "AI_MODELS", ...DB_VARS] as const;

interface Args {
  countries: CountryCode[] | null;
  limit: number | null;
  maxTokens: number;
  redecide: boolean;
  recheck: boolean;
}

const errorText = (error: unknown) => redactSecrets(error instanceof Error ? error.message : String(error));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const fmt = (n: number) => n.toLocaleString("en-US");

function parseArgs(argv: string[]): Args {
  const args: Args = { countries: null, limit: null, maxTokens: DEFAULT_MAX_TOKENS, redecide: false, recheck: false };
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].split("=", 2);
    const value = () => inline ?? argv[++i] ?? "";
    if (name === "--countries") args.countries = parseCountries(value());
    else if (argv[i] === "--redecide") args.redecide = true;
    else if (argv[i] === "--recheck") args.recheck = true;
    else if (name === "--limit" || name === "--max-tokens") {
      const raw = value();
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1) throw new Error(`${name} needs a whole number of 1 or more, got "${raw}"`);
      if (name === "--limit") args.limit = n;
      else args.maxTokens = n;
    } else throw new Error(`unknown option "${argv[i]}". Use --countries, --limit N, --max-tokens N, --redecide or --recheck.`);
  }
  if (args.redecide && args.recheck) throw new Error("use --redecide or --recheck, not both");
  return args;
}

/** --redecide: the rules again on saved evidence. No web, no AI, no token use. */
async function redecide(args: Args): Promise<void> {
  loadLocalEnv();
  const missing = missingVars(DB_VARS);
  if (missing.length > 0) throw new Error(`missing environment variable(s): ${missing.join(", ")}`);
  const db = createScriptClient();
  await requireFitMigrations(db);
  const all = (await loadRedecideRows(db)).filter((r) => matchesCountries(r, args.countries));
  const rows = args.limit !== null ? all.slice(0, args.limit) : all;
  console.log("Decide again from saved evidence (no web, no AI)");
  console.log(`Checked investors: ${rows.length}`);

  const counts = { fit: 0, likely: 0, review: 0, not_fit: 0 };
  const moves = new Map<string, number>();
  let noEvidence = 0;
  for (const row of rows) {
    const d = redecideFit(row);
    if (!d) {
      noEvidence++;
      continue;
    }
    await saveRedecided(db, row, d);
    counts[d.status]++;
    if (d.status === row.fit_status) continue;
    const move = `${row.fit_status} -> ${d.status}`;
    moves.set(move, (moves.get(move) ?? 0) + 1);
    if (!isCi()) console.log(`  ${row.name}: ${move}, ${d.reason}`);
  }
  console.log("");
  console.log(`Fit:         ${counts.fit}`);
  console.log(`Likely:      ${counts.likely}`);
  console.log(`Review:      ${counts.review}`);
  console.log(`Not fit:     ${counts.not_fit}`);
  console.log(`No evidence: ${noEvidence} (left as they were)`);
  console.log(`Changed:     ${[...moves].map(([m, n]) => `${m} ${n}`).join(", ") || "none"}`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.redecide) return redecide(args);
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
  await requireFitMigrations(db);
  const { runner } = await ModelRunner.create({ config: aiConfig, maxTokens: args.maxTokens, readDb: db, testMode: false });

  const all = (await loadQualifyCandidates(db, args.recheck)).filter((f) => matchesCountries(f, args.countries));
  const people = all.filter((f) => f.type === "angel");
  const noWebsite = all.filter((f) => f.type !== "angel" && !f.website);
  const ready = all.filter((f) => f.type !== "angel" && f.website);
  const firms = args.limit !== null ? ready.slice(0, args.limit) : ready;

  console.log("Qualify early-stage investors on their own websites (AI search off)");
  console.log(`Countries:  ${args.countries?.join(", ") ?? "all"} (based in or investing in)`);
  console.log(`${args.recheck ? "Checked:   " : "Unchecked: "} ${all.length} with early deals (${all.filter((f) => (f.early_deal_count ?? 0) > 0).length}) or early stage in an investor list or found by scan:fit`);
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
        return (await runner.call(prompt, false, { noThinking: true })).answer.text;
      } catch (error) {
        if (error instanceof ModelsUsedUp || attempt >= MAX_RETRIES) throw error;
        console.log(`    AI call failed (${errorText(error)}); retry ${attempt + 1} of ${MAX_RETRIES}`);
        await sleep(5_000 * (attempt + 1));
      }
    }
  };

  const counts = { fit: 0, likely: 0, not_fit: 0, review: 0, failed: 0, kept: 0 };
  let stopReason: string | null = null;
  for (const [i, firm] of firms.entries()) {
    if (!runner.hasModel()) {
      stopReason = new ModelsUsedUp().message;
      break;
    }
    try {
      const result = await qualifyFirm({ id: firm.id, name: firm.name, website: firm.website as string, early_deal_count: firm.early_deal_count ?? 0, scan: readScan(firm.fit_scan), directory: readClaims(firm.directory_data) }, { fetcher, ask });
      const saved = await saveFit(db, firm.id, firm.fit_status, result);
      counts[saved.status]++;
      if (saved.kept) counts.kept++;
      if (!ci) console.log(`[${i + 1}/${firms.length}] ${firm.name} ${firm.website}: ${saved.status}, ${saved.reason}${saved.kept ? ` (earlier reading kept; this time: ${result.evidence.site_problem})` : ""}`);
    } catch (error) {
      if (error instanceof ModelsUsedUp) {
        stopReason = error.message;
        break;
      }
      counts.failed++;
      if (!ci) console.log(`[${i + 1}/${firms.length}] ${firm.name}: not saved, error: ${errorText(error)}`);
    }
    if (ci && ((i + 1) % PROGRESS_EVERY === 0 || i + 1 === firms.length)) {
      console.log(`  ${i + 1}/${firms.length} checked: fit ${counts.fit}, likely ${counts.likely}, review ${counts.review}, not fit ${counts.not_fit}, errors ${counts.failed}`);
    }
  }

  console.log("");
  if (stopReason) console.log(`Stopped: ${stopReason}. The rest stay as they were; run again later.`);
  console.log(`Fit:            ${counts.fit}`);
  console.log(`Likely:         ${counts.likely}`);
  console.log(`Review:         ${counts.review}`);
  console.log(`Not fit:        ${counts.not_fit}`);
  if (args.recheck) console.log(`Kept:           ${counts.kept} (site not read this time; earlier reading kept, counted above)`);
  console.log(`Not saved:      ${counts.failed}${counts.failed ? " (errors)" : ""}`);
  console.log(`Web requests:   ${fetcher.requestCount} (robots.txt, terms and investor pages)`);
  console.log(`AI:             ${runner.totals.plainCalls} call(s) without search, ${fmt(runner.totals.totalTokens)} tokens`);
  const avg = averageTokens(runner.totals);
  if (avg) console.log(`Average:        ${fmt(avg.total)} tokens per call (${fmt(avg.input)} in, ${fmt(avg.output)} out)`);
  console.log("Models (use so far, all runs):");
  runner.printUsage();
  if (!ci) console.log("\nNext: npm run export:fit");
}

main().catch((err: unknown) => {
  console.error(`qualify failed: ${errorText(err)}`);
  process.exitCode = 1;
});
