// npm run import:directory -- --file data/x.csv --source "name"            import an investor list
// npm run import:directory -- --file data/x.csv --source "name" --dry-run  counts only, touches nothing
// npm run import:directory -- --file data/x.csv --source "name" --map "name=Header,website=Header"
//
// The format is found from the headers (scripts/lib/directory/formats.ts). For any other file,
// --dry-run prints the headers and --map says which column is what. Saves every investor,
// also when stage, AI, B2B or geography is missing; every row left out is counted with a
// reason. Fills empty fields only. Never saves emails or phone numbers. Nothing is fetched
// from the web, no AI call. Safe to run twice.

import { existsSync, readFileSync } from "node:fs";
import { parseCsvRows } from "../shared/lib/csv.ts";
import { detectFormat, headerName, MAP_FIELDS } from "./lib/directory/formats.ts";
import { importFile } from "./lib/directory/run.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";

function parseArgs(argv: string[]) {
  const args = { file: "", source: "", map: null as string | null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dry-run") {
      args.dryRun = true;
      continue;
    }
    const m = /^--(file|source|map)(?:=([\s\S]*))?$/.exec(argv[i]);
    if (!m) throw new Error(`unknown option "${argv[i]}". Use --file, --source, --map or --dry-run.`);
    const value = (m[2] ?? argv[++i] ?? "").trim();
    if (!value || (m[2] === undefined && value.startsWith("--"))) throw new Error(`--${m[1]} needs a value`);
    args[m[1] as "file" | "source" | "map"] = value;
  }
  if (!args.file) throw new Error('--file is missing. Example: --file data/x.csv --source "name"');
  if (!args.source) throw new Error('--source is missing. Example: --source "No Warm Intro"');
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(args.file)) throw new Error(`${args.file} not found.`);

  const header = parseCsvRows(readFileSync(args.file, "utf8"))[0] ?? [];
  if (args.map === null && header.length > 0 && !detectFormat(header)) {
    console.log(`Unknown format: ${args.file}. Its headers:`);
    for (const h of header) console.log(`  ${headerName(h) || "(empty)"}`);
    console.log("0 rows saved.");
    console.log(`Say which column is what with --map "name=Header,website=Header,stage=Header". Fields: ${MAP_FIELDS.join(", ")}`);
    if (!args.dryRun) process.exitCode = 1;
    return;
  }

  let db = null;
  if (!args.dryRun) {
    loadLocalEnv();
    const missing = missingVars(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"]);
    if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
    db = createScriptClient();
  }
  await importFile({ file: args.file, source: args.source, map: args.map, db });
}

main().catch((err: unknown) => {
  console.error(`import:directory failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
