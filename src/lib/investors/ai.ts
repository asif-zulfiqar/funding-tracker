// AI calls of the old AI-checked tab: its search box and "Enrich with AI" for one investor. Hidden
// since the dashboard reads the owner's database: they need the older tables, and no page imports
// this file. The AI calls themselves are made by src/lib/database/ai.ts.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FitStatus } from "../../../shared/constants.ts";
import { ModelsUsedUp } from "../../../shared/lib/collect/model-runner.ts";
import { readClaims } from "../../../shared/lib/directory/claims.ts";
import { readScan } from "../../../shared/lib/qualify/decide.ts";
import { qualifyFirm } from "../../../shared/lib/qualify/qualify-firm.ts";
import { saveFit } from "../../../shared/lib/qualify/store.ts";
import { createFetcher } from "../../../shared/lib/verify/fetcher.ts";
import { askForFilters, createRunner, UNREADABLE, UserError } from "../database/ai.ts";
import { buildSearchPrompt, readSearchAnswer, type SearchAnswer } from "./ai-filters.ts";
import { dbProblem, enrichBlock, loadSources } from "./data.ts";

const ENRICH_TIMEOUT_MS = 60_000;

export async function searchWithAi(db: SupabaseClient, question: string): Promise<SearchAnswer> {
  const [runner, sources] = await Promise.all([createRunner(db), loadSources(db)]);
  const read = readSearchAnswer(await askForFilters(runner, buildSearchPrompt(question, sources)), question, sources);
  if (!read) throw new UserError(UNREADABLE);
  return read;
}

/** npm run qualify for one investor. Returns what happened, in one sentence. */
export async function enrichInvestor(db: SupabaseClient, id: string): Promise<{ read: boolean; message: string }> {
  const { data, error } = await db
    .from("investors").select("id, name, type, website, early_deal_count, directory_data, fit_scan, fit_status").eq("id", id).maybeSingle();
  if (error) throw new UserError(dbProblem(error));
  if (!data) throw new UserError("This investor is no longer in the database.");
  const firm = data as { id: string; name: string; type: string | null; website: string | null; early_deal_count: number | null; directory_data: unknown; fit_scan: unknown; fit_status: FitStatus };
  const block = enrichBlock(firm);
  if (block || !firm.website) throw new UserError(block ?? "No website is saved for this investor.");
  const runner = await createRunner(db);
  if (!runner.hasModel()) throw new ModelsUsedUp();

  const result = await qualifyFirm(
    { id: firm.id, name: firm.name, website: firm.website, early_deal_count: firm.early_deal_count ?? 0, scan: readScan(firm.fit_scan), directory: readClaims(firm.directory_data) },
    {
      fetcher: createFetcher(),
      ask: async (prompt) => (await runner.call(prompt, false, { noThinking: true, timeoutMs: ENRICH_TIMEOUT_MS }, true)).answer.text,
    },
  );
  const saved = await saveFit(db, firm.id, firm.fit_status, result);
  const problem = result.evidence.site_problem;
  if (problem) {
    return { read: false, message: `The website could not be used: ${problem}.${saved.kept ? " The earlier reading was kept." : ""}` };
  }
  const found = Object.keys(result.evidence.quotes).length;
  return { read: true, message: found > 0 ? `Website read: ${found} answer(s) with a verified quote. Only empty fields were filled.` : "Website read, but it states none of the points." };
}
