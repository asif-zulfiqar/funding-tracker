// Qwen through the OpenAI-compatible Responses API, with its built-in web search.
// Docs: https://www.alibabacloud.com/help/en/model-studio/web-search
// Scripts only: uses AI_API_KEY. Never log the key.

import OpenAI from "openai";
import { requireEnv } from "../env.ts";
import { countSearches, extractSources, readOutputText, readTokenUsage, type TokenUsage } from "./sources.ts";

export interface AiConfig {
  apiKey: string;
  baseURL: string;
  /** From AI_MODELS, comma-separated. The first is used; retries move to the next one. */
  models: string[];
}

export function loadAiConfig(): AiConfig {
  const models = requireEnv("AI_MODELS")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  if (models.length === 0) throw new Error("AI_MODELS has no model names");
  return { apiKey: requireEnv("AI_API_KEY"), baseURL: requireEnv("AI_BASE_URL"), models };
}

export function createAiClient(config: AiConfig): OpenAI {
  // Retries are done by collect.ts, so each one is counted against the search limit.
  return new OpenAI({ apiKey: config.apiKey, baseURL: config.baseURL, timeout: 300_000, maxRetries: 0 });
}

export interface AiAnswer {
  text: string;
  sources: string[];
  searches: number;
  tokens: TokenUsage;
}

const MAX_OUTPUT_TOKENS = 12_000;

/** One call with web search. */
export async function askWithSearch(client: OpenAI, model: string, prompt: string): Promise<AiAnswer> {
  const response = await client.responses.create({
    model,
    input: prompt,
    tools: [{ type: "web_search" }],
    max_output_tokens: MAX_OUTPUT_TOKENS,
  });
  return {
    text: readOutputText(response),
    sources: extractSources(response.output),
    searches: countSearches(response),
    tokens: readTokenUsage(response),
  };
}

/** One call without any tools, used only to fix the JSON format of an earlier answer. */
export async function askWithoutSearch(client: OpenAI, model: string, prompt: string): Promise<AiAnswer> {
  const response = await client.responses.create({ model, input: prompt, max_output_tokens: MAX_OUTPUT_TOKENS });
  return { text: readOutputText(response), sources: [], searches: 0, tokens: readTokenUsage(response) };
}
