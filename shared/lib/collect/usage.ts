// Token and search use per model, so the --max-tokens limit holds across runs.
// Full runs record use in the db_ai_usage table; --test runs record it in a local file
// (data/collect-test-usage.json), because test mode writes nothing to the database.
// The limit always counts both.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export interface ModelUsage {
  tokens: number;
  searches: number;
  /** The API answered AllocationQuota.FreeTierOnly: the model's free quota is used up. */
  exhausted: boolean;
}

export const DEFAULT_MAX_TOKENS = 900_000;
export const TEST_USAGE_FILE = path.join("data", "collect-test-usage.json");

export const emptyUsage = (): ModelUsage => ({ tokens: 0, searches: 0, exhausted: false });

export function combineUsage(a: ModelUsage | undefined, b: ModelUsage | undefined): ModelUsage {
  return {
    tokens: (a?.tokens ?? 0) + (b?.tokens ?? 0),
    searches: (a?.searches ?? 0) + (b?.searches ?? 0),
    exhausted: Boolean(a?.exhausted || b?.exhausted),
  };
}

/** Why a model cannot be used, or null if it can. */
export function modelBlockReason(usage: ModelUsage, maxTokens: number): string | null {
  if (usage.exhausted) return "free quota used up (AllocationQuota.FreeTierOnly)";
  if (usage.tokens >= maxTokens) return `reached --max-tokens (${usage.tokens.toLocaleString("en-US")} of ${maxTokens.toLocaleString("en-US")})`;
  return null;
}

/** First model, in AI_MODELS order, that can still be used; null if none. */
export function pickModel(models: readonly string[], usageOf: (model: string) => ModelUsage, maxTokens: number): string | null {
  return models.find((m) => modelBlockReason(usageOf(m), maxTokens) === null) ?? null;
}

export async function loadUsageFile(file = TEST_USAGE_FILE): Promise<Map<string, ModelUsage>> {
  try {
    const raw = JSON.parse(await readFile(/* turbopackIgnore: true */ file, "utf8")) as Record<string, Partial<ModelUsage>>;
    return new Map(
      Object.entries(raw).map(([model, u]) => [
        model,
        { tokens: Number(u.tokens) || 0, searches: Number(u.searches) || 0, exhausted: u.exhausted === true },
      ]),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Map();
    throw error;
  }
}

export async function saveUsageFile(usage: Map<string, ModelUsage>, file = TEST_USAGE_FILE): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(Object.fromEntries(usage), null, 2));
  await rename(`${file}.tmp`, file);
}

/** Average tokens per call of a run, or null when there was no call. */
export function averageTokens(t: { searchCalls: number; plainCalls: number; inputTokens: number; outputTokens: number; totalTokens: number }): { input: number; output: number; total: number } | null {
  const calls = t.searchCalls + t.plainCalls;
  if (calls === 0) return null;
  return { input: Math.round(t.inputTokens / calls), output: Math.round(t.outputTokens / calls), total: Math.round(t.totalTokens / calls) };
}
