// npm run scan:voice                                 scan every VC firm's website not scanned yet
// npm run scan:voice -- --countries PK,AE,QA,SA      only firms based in, or investing in, these countries
// npm run scan:voice -- --limit 20                   at most this many firms this run
// npm run scan:voice -- --concurrency 4              sites read in parallel (default 8, max 10)
//
// Looks on each firm's own website for Voice AI, in code only (no AI call): startups from
// data/voice-startups.csv and a few phrases ("voice ai", "speech recognition", ...).
// The same website rules as npm run verify: robots.txt first, the terms page if the home page
// links one (a ban on automated access means nothing is used), then only the home page and the
// portfolio page. One request at a time per site, at least 2 s apart (longer if robots.txt
// asks), 20 s timeout; a block or CAPTCHA is never worked around. Only different sites run in
// parallel. Never changes check_status. Saves after each firm; a stopped run resumes.
// The startup list comes from data/voice-startups.csv, or from the VOICE_STARTUPS_CSV variable
// (the same CSV text; used by the weekly GitHub Actions run, where data/ does not exist).
// With CI=true only counts are printed, never names or data.

import { existsSync, readFileSync } from "node:fs";
import type { CountryCode } from "../shared/constants.ts";
import { parseCountries } from "./lib/collect/tasks.ts";
import { isCi } from "./lib/ci.ts";
import { parseCsv } from "../shared/lib/csv.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";
import { createFetcher } from "../shared/lib/verify/fetcher.ts";
import { matchesCountries } from "../shared/lib/verify/vc-firms.ts";
import { planStartups, VOICE_STARTUPS_FILE } from "./lib/voice/match.ts";
import { createHostGate, groupBySite, runPool, scanFirm } from "./lib/voice/scan-site.ts";
import { loadFirmsToScan, saveScan } from "./lib/voice/store.ts";

const DEFAULT_CONCURRENCY = 8;
const MAX_CONCURRENCY = 10;
const MIN_DELAY_MS = 2_000;
const PROGRESS_EVERY = 50;

interface Args {
  countries: CountryCode[] | null;
  limit: number | null;
  concurrency: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { countries: null, limit: null, concurrency: DEFAULT_CONCURRENCY };
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].split("=", 2);
    const value = () => inline ?? argv[++i] ?? "";
    if (name === "--countries") args.countries = parseCountries(value());
    else if (name === "--limit" || name === "--concurrency") {
      const raw = value();
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1) throw new Error(`${name} needs a whole number of 1 or more, got "${raw}"`);
      if (name === "--concurrency" && n > MAX_CONCURRENCY) throw new Error(`--concurrency is at most ${MAX_CONCURRENCY}, got ${n}`);
      if (name === "--limit") args.limit = n;
      else args.concurrency = n;
    } else throw new Error(`unknown option "${argv[i]}". Use --countries, --limit N and/or --concurrency N.`);
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const ci = isCi();
  loadLocalEnv();
  let startupsCsv: string;
  let startupsFrom: string;
  if (existsSync(VOICE_STARTUPS_FILE)) {
    startupsCsv = readFileSync(VOICE_STARTUPS_FILE, "utf8");
    startupsFrom = VOICE_STARTUPS_FILE;
  } else if (process.env.VOICE_STARTUPS_CSV?.trim()) {
    startupsCsv = process.env.VOICE_STARTUPS_CSV;
    startupsFrom = "VOICE_STARTUPS_CSV";
  } else {
    throw new Error(`${VOICE_STARTUPS_FILE} not found and VOICE_STARTUPS_CSV is not set. Create the file (header: name,domain,match) or set the variable.`);
  }
  const list = planStartups(parseCsv(startupsCsv));

  const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  const db = createScriptClient();

  const all = (await loadFirmsToScan(db)).filter((f) => matchesCountries(f, args.countries));
  const firms = args.limit !== null ? all.slice(0, args.limit) : all;
  const sites = groupBySite(firms);

  console.log("Scan VC firm websites for Voice AI (code only, no AI)");
  console.log(`Countries:  ${args.countries?.join(", ") ?? "all"} (based in or investing in)`);
  console.log(`Firms:      ${firms.length} to scan now, ${all.length} not scanned in all (${sites.length} site(s))`);
  console.log(`Startups:   ${list.startups.length} from ${startupsFrom} (${list.skipped.length} row(s) skipped)`);
  console.log(`Parallel:   ${args.concurrency} site(s) at a time; one request at a time per site, 2 s apart\n`);

  // Requests to one host stay 2 s apart even if two fetchers reach it.
  const gatedFetch = createHostGate(MIN_DELAY_MS);
  const counts = { yes: 0, not_found: 0, unread: 0, failed: 0 };
  let done = 0;
  let requests = 0;

  await runPool(sites, args.concurrency, async (site) => {
    const fetcher = createFetcher({ minDelayMs: MIN_DELAY_MS, fetchImpl: gatedFetch });
    for (const firm of site) {
      let line: string;
      try {
        const scan = await scanFirm(firm.website, fetcher, list.startups, undefined, firm.name);
        await saveScan(db, firm.id, scan);
        if (scan.found === "yes") {
          counts.yes++;
          const what = scan.matches.map((m) => m.startup ?? `"${m.phrase}"`).slice(0, 5).join(", ");
          line = `yes: ${what}${scan.matches.length > 5 ? ", ..." : ""}`;
        } else if (scan.found === "not_found") {
          counts.not_found++;
          line = "not found";
        } else {
          counts.unread++;
          line = `not read: ${scan.note.reason}`;
        }
      } catch (error) {
        counts.failed++;
        line = `error, left for the next run: ${redactSecrets(error instanceof Error ? error.message : String(error))}`;
      }
      done++;
      if (!ci) console.log(`[${done}/${firms.length}] ${firm.name} (${firm.country ?? "?"}) ${firm.website}: ${line}`);
      else if (done % PROGRESS_EVERY === 0 || done === firms.length) {
        console.log(`  ${done}/${firms.length} scanned: yes ${counts.yes}, not found ${counts.not_found}, not read ${counts.unread}, errors ${counts.failed}`);
      }
    }
    requests += fetcher.requestCount;
  });

  console.log("");
  console.log(`Voice AI found:      ${counts.yes}`);
  console.log(`Not found:           ${counts.not_found} (a firm already "yes" stays "yes")`);
  console.log(`Site not read:       ${counts.unread} (voice_ai unchanged; reason saved)`);
  console.log(`Errors:              ${counts.failed}${counts.failed ? " (not saved; scanned again next run)" : ""}`);
  console.log(`Web requests:        ${requests} (robots.txt, terms and firm pages)`);
  if (!ci) console.log("\nNext: npm run export:voice");
}

main().catch((err: unknown) => {
  console.error(`scan:voice failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
