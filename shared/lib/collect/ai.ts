// Qwen through the native DashScope HTTP API, with enable_search (free "max" strategy).
// Docs: https://help.aliyun.com/en/model-studio/web-search
// Server side only (scripts and server actions): uses AI_API_KEY. Never log the key.

import { requireEnv } from "../env.ts";
import {
  buildRequestBody,
  ENDPOINT_PATHS,
  parseResponseBody,
  resolveModel,
  type RequestOptions,
  type SearchResult,
} from "./dashscope.ts";
import { checkBaseUrl } from "./guards.ts";

export interface AiConfig {
  apiKey: string;
  /** Ends with /api/v1, no trailing slash. */
  baseUrl: string;
  /** From AI_MODELS, comma-separated, in order of use. Entries may end in @text or @multimodal. */
  models: string[];
}

export function loadAiConfig(): AiConfig {
  const baseUrl = requireEnv("AI_BASE_URL").replace(/\/+$/, "");
  const problem = checkBaseUrl(baseUrl);
  if (problem) throw new Error(problem);
  const models = requireEnv("AI_MODELS")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  if (models.length === 0) throw new Error("AI_MODELS has no model names");
  return { apiKey: requireEnv("AI_API_KEY"), baseUrl, models };
}

export interface AiAnswer {
  text: string;
  sources: SearchResult[];
  searches: number;
  tokens: { input: number; output: number; total: number };
}

const MIN_GAP_MS = 1_000; // at most 1 call per second
const TIMEOUT_MS = 300_000;
let lastCallAt = 0;

async function pace(): Promise<void> {
  const wait = lastCallAt + MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastCallAt = Date.now();
}

/**
 * One call. With search=true it sends enable_search with search_strategy "max", forced_search
 * and enable_source; with search=false it sends no search at all (used to fix JSON format).
 * Throws DashScopeError on an API error.
 */
export async function askModel(
  config: AiConfig,
  modelEntry: string,
  prompt: string,
  search: boolean,
  options: RequestOptions = {},
): Promise<AiAnswer> {
  const { model, kind } = resolveModel(modelEntry);
  const body = buildRequestBody(kind, model, prompt, search, options); // throws if it could be paid
  await pace();
  const response = await fetch(`${config.baseUrl}${ENDPOINT_PATHS[kind]}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "X-DashScope-SSE": "enable",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
  });
  const parsed = parseResponseBody(response.status, await response.text());
  return {
    text: parsed.text,
    sources: search ? parsed.searchResults : [],
    // The count is set during intent detection; with forced_search there is at least one search.
    searches: search ? (parsed.searchCount ?? 1) : 0,
    tokens: parsed.tokens,
  };
}
