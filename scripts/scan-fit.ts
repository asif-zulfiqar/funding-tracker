// npm run scan:fit                          scan every investor's website not scanned or qualified yet
// npm run scan:fit -- --limit 20            at most this many investors this run
// npm run scan:fit -- --concurrency 4       sites read in parallel (default 8, max 10)
//
// Reads investors' own websites for early stage, AI, B2B and geography with phrase rules, in
// code only: no AI call, no tokens. The same website rules and pages as npm run qualify; one
// request at a time per site, at least 2 s apart; only different sites run in parallel.
// Saves the exact sentences in fit_scan; from them alone an investor is likely at most.
// npm run qualify still reads these investors later and may replace the result.
// Saves after each investor; a stopped run resumes; a failure never stops the run.
// With CI=true only counts are printed, never names or data.

import { isCi } from "./lib/ci.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { loadScanCandidates, saveFitScan, scanInvestor } from "./lib/qualify/scan.ts";
import { createScriptClient } from "./lib/supabase.ts";
import { createHostGate, groupBySite, runPool } from "./lib/voice/scan-site.ts";
import { createFetcher } from "../shared/lib/verify/fetcher.ts";

const DEFAULT_CONCURRENCY = 8;
const MAX_CONCURRENCY = 10;
const MIN_DELAY_MS = 2_000;
const PROGRESS_EVERY = 50;

const errorText = (error: unknown) => redactSecrets(error instanceof Error ? error.message : String(error));

function parseArgs(argv: string[]): { limit: number | null; concurrency: number } {
  const args = { limit: null as number | null, concurrency: DEFAULT_CONCURRENCY };
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].split("=", 2);
    if (name !== "--limit" && name !== "--concurrency") throw new Error(`unknown option "${argv[i]}". Use --limit N and/or --concurrency N.`);
    const raw = inline ?? argv[++i] ?? "";
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1) throw new Error(`${name} needs a whole number of 1 or more, got "${raw}"`);
    if (name === "--concurrency" && n > MAX_CONCURRENCY) throw new Error(`--concurrency is at most ${MAX_CONCURRENCY}, got ${n}`);
    if (name === "--limit") args.limit = n;
    else args.concurrency = n;
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const ci = isCi();
  loadLocalEnv();
  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  const db = createScriptClient();

  const all = await loadScanCandidates(db);
  const investors = args.limit !== null ? all.slice(0, args.limit) : all;
  const sites = groupBySite(investors);
  console.log("Scan investors' own websites for early stage, AI, B2B and geography (code only, no AI)");
  console.log(`Investors:  ${investors.length} to scan now, ${all.length} not scanned in all (${sites.length} site(s))`);
  console.log(`Parallel:   ${args.concurrency} site(s) at a time; one request at a time per site, 2 s apart\n`);

  // Requests to one host stay 2 s apart even if two fetchers reach it.
  const gatedFetch = createHostGate(MIN_DELAY_MS);
  const counts = { early: 0, ai: 0, b2b: 0, consumer: 0, geography: 0, nothing: 0, likely: 0, notFit: 0, unread: 0, failed: 0 };
  let done = 0;
  let requests = 0;

  await runPool(sites, args.concurrency, async (site) => {
    const fetcher = createFetcher({ minDelayMs: MIN_DELAY_MS, fetchImpl: gatedFetch });
    for (const investor of site) {
      let line: string;
      try {
        const r = await scanInvestor(investor, fetcher);
        const status = await saveFitScan(db, investor.id, r);
        const a = r.answers;
        if (!a) {
          counts.unread++;
          line = `not read: ${r.scan.site_problem}`;
        } else {
          if (a.stages?.value.some((s) => s === "pre_seed" || s === "seed")) counts.early++;
          if (a.aiFocus) counts.ai++;
          if (a.b2b?.value === "yes") counts.b2b++;
          if (a.b2b?.value === "consumer_only") counts.consumer++;
          if (a.geoScope) counts.geography++;
          const found = [a.stages && `stages ${a.stages.value.join("/")}${a.stages.only ? " only" : ""}`, a.aiFocus && "AI", a.b2b && `B2B ${a.b2b.value}`, a.geoScope && `geography ${a.geoScope.value}`].filter(Boolean);
          if (found.length === 0) counts.nothing++;
          line = found.join(", ") || "nothing found";
        }
        if (status === "likely") counts.likely++;
        if (status === "not_fit") counts.notFit++;
        if (status) line += ` -> ${status}`;
      } catch (error) {
        counts.failed++;
        line = `error, left for the next run: ${errorText(error)}`;
      }
      done++;
      if (!ci) console.log(`[${done}/${investors.length}] ${investor.name} ${investor.website}: ${line}`);
      if (done % PROGRESS_EVERY === 0 || (ci && done === investors.length)) {
        console.log(`  ${done}/${investors.length} scanned: early stage ${counts.early}, AI ${counts.ai}, B2B ${counts.b2b}, geography ${counts.geography}, likely ${counts.likely}, not read ${counts.unread}, errors ${counts.failed}`);
      }
    }
    requests += fetcher.requestCount;
  });

  console.log("");
  console.log(`Early stage:    ${counts.early}`);
  console.log(`AI:             ${counts.ai}`);
  console.log(`B2B:            ${counts.b2b} (consumer only: ${counts.consumer})`);
  console.log(`Geography:      ${counts.geography}`);
  console.log(`Nothing found:  ${counts.nothing}`);
  console.log(`Not read:       ${counts.unread} (reason saved)`);
  console.log(`Status set:     likely ${counts.likely}, not fit ${counts.notFit}; the rest stay unchecked`);
  console.log(`Errors:         ${counts.failed}${counts.failed ? " (not saved; scanned again next run)" : ""}`);
  console.log(`Web requests:   ${requests} (robots.txt, terms and investor pages); AI calls: 0`);
  if (!ci) console.log("\nNext: npm run stats, then npm run qualify");
}

main().catch((err: unknown) => {
  console.error(`scan:fit failed: ${errorText(err)}`);
  process.exitCode = 1;
});
