// The AI call of "Ask with AI". The same code and zero-cost guards as the scripts (search off,
// thinking off, token limit per model, date cutoff, use recorded in db_ai_usage), with the
// logged-in user's database client.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAiConfig } from "../../../shared/lib/collect/ai.ts";
import { DashScopeError } from "../../../shared/lib/collect/dashscope.ts";
import { isPastFreeCutoff } from "../../../shared/lib/collect/guards.ts";
import { ModelRunner, ModelsUsedUp } from "../../../shared/lib/collect/model-runner.ts";
import { DEFAULT_MAX_TOKENS } from "../../../shared/lib/collect/usage.ts";
import { redactSecrets } from "../../../shared/lib/env.ts";
import { buildListPrompt, readListAnswer, type ListAnswer } from "./ai-filters.ts";
import { MAX_ANSWER_TOKENS } from "./ai-limits.ts";
import { loadMenus } from "./data.ts";
import type { ListKey } from "./lists.ts";

/** An error whose message is meant for the user. */
export class UserError extends Error {}

const SEARCH_TIMEOUT_MS = 20_000;

export async function createRunner(db: SupabaseClient): Promise<ModelRunner> {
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

export const askForFilters = async (runner: ModelRunner, prompt: string): Promise<string> =>
  (await runner.call(prompt, false, { noThinking: true, maxOutputTokens: MAX_ANSWER_TOKENS, timeoutMs: SEARCH_TIMEOUT_MS }, true)).answer.text;

export const UNREADABLE = "The AI answer could not be read. Please word the question differently.";

/** The filters a question asks for: only the open tab's own, with the menu values that are in the data. */
export async function searchListWithAi(db: SupabaseClient, list: ListKey, question: string): Promise<ListAnswer> {
  const [runner, menus] = await Promise.all([createRunner(db), loadMenus(db, list)]);
  const read = readListAnswer(list, await askForFilters(runner, buildListPrompt(list, question, menus)), question, menus);
  if (!read) throw new UserError(UNREADABLE);
  return read;
}
