// AI calls made by the dashboard: the search box and "Enrich with AI" for one investor. The same
// code and zero-cost guards as the scripts (search off, thinking off, token limit per model,
// date cutoff, use recorded in model_usage), with the logged-in user's database client.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FitStatus } from "../../../shared/constants.ts";
import { loadAiConfig } from "../../../shared/lib/collect/ai.ts";
import { DashScopeError } from "../../../shared/lib/collect/dashscope.ts";
import { isPastFreeCutoff } from "../../../shared/lib/collect/guards.ts";
import { ModelRunner, ModelsUsedUp } from "../../../shared/lib/collect/model-runner.ts";
import { DEFAULT_MAX_TOKENS } from "../../../shared/lib/collect/usage.ts";
import { readClaims } from "../../../shared/lib/directory/claims.ts";
import { redactSecrets } from "../../../shared/lib/env.ts";
import { readScan } from "../../../shared/lib/qualify/decide.ts";
import { qualifyFirm } from "../../../shared/lib/qualify/qualify-firm.ts";
import { saveFit } from "../../../shared/lib/qualify/store.ts";
import { createFetcher } from "../../../shared/lib/verify/fetcher.ts";
import { buildMasterPrompt, readMasterAnswer, type MasterAnswer } from "../master/ai-filters.ts";
import { loadMenus } from "../master/data.ts";
import type { ListKey } from "../master/lists.ts";
import { buildSearchPrompt, MAX_ANSWER_TOKENS, readSearchAnswer, type SearchAnswer } from "./ai-filters.ts";
import { dbProblem, enrichBlock, loadSources } from "./data.ts";

/** An error whose message is meant for the user. */
export class UserError extends Error {}

const SEARCH_TIMEOUT_MS = 20_000;
const ENRICH_TIMEOUT_MS = 60_000;

async function createRunner(db: SupabaseClient): Promise<ModelRunner> {
  if (isPastFreeCutoff(new Date())) throw new UserError("AI is turned off: its free period is over (9 January 2027).");
  let config;
  try {
    config = loadAiConfig();
  } catch (error) {
    // Names the variable, never its value.
    throw new UserError(`AI is not set up on this server: ${redactSecrets((error as Error).message)}.`);
  }
  return (await ModelRunner.create({ config, maxTokens: DEFAULT_MAX_TOKENS, readDb: db, testMode: false })).runner;
}

/** What went wrong with an AI call, without the raw error (that goes to the server log, keys removed). */
export function aiProblem(error: unknown): string {
  if (error instanceof UserError) return error.message;
  console.error(redactSecrets(error instanceof Error ? error.message : String(error)));
  if (error instanceof ModelsUsedUp) return "AI is not available: every model has used up its free quota or reached the 900,000 token limit.";
  if (error instanceof DashScopeError) return `AI is not available right now (HTTP ${error.status}${error.code ? ` ${error.code}` : ""}).`;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return "The AI took too long to answer. Please try again.";
  return "AI is not available right now. Please try again later.";
}

const askForFilters = async (runner: ModelRunner, prompt: string): Promise<string> =>
  (await runner.call(prompt, false, { noThinking: true, maxOutputTokens: MAX_ANSWER_TOKENS, timeoutMs: SEARCH_TIMEOUT_MS }, true)).answer.text;

const UNREADABLE = "The AI answer could not be read. Please word the question differently.";

export async function searchWithAi(db: SupabaseClient, question: string): Promise<SearchAnswer> {
  const [runner, sources] = await Promise.all([createRunner(db), loadSources(db)]);
  const read = readSearchAnswer(await askForFilters(runner, buildSearchPrompt(question, sources)), question, sources);
  if (!read) throw new UserError(UNREADABLE);
  return read;
}

/** The same for a master list: its own filters, with the menu values that are in the data. */
export async function searchListWithAi(db: SupabaseClient, list: ListKey, question: string): Promise<MasterAnswer> {
  const [runner, menus] = await Promise.all([createRunner(db), loadMenus(db, list)]);
  const read = readMasterAnswer(list, await askForFilters(runner, buildMasterPrompt(list, question, menus)), question, menus);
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
