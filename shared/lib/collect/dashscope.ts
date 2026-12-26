// Native DashScope HTTP API (not the OpenAI-compatible or Responses API).
// Docs: https://help.aliyun.com/en/model-studio/web-search
// Pure helpers only (endpoints, request bodies, response parsing), so they can be tested.

import { assertFreeRequest } from "./guards.ts";
import { isPlainObject } from "./json.ts";

export type EndpointKind = "text" | "multimodal";

export const ENDPOINT_PATHS: Record<EndpointKind, string> = {
  text: "/services/aigc/text-generation/generation",
  multimodal: "/services/aigc/multimodal-generation/generation",
};

/**
 * Which generation endpoint a model uses. The docs show qwen4-max on the multimodal endpoint.
 * Newer natively multimodal families (Qwen4, Qwen3.5 and later, VL, Omni, QVQ) use it too;
 * other text models (qwen-max/plus/flash, qwen3, deepseek, ...) use text-generation.
 * Override in AI_MODELS with a suffix: "model@text" or "model@multimodal".
 */
export function resolveModel(entry: string): { model: string; kind: EndpointKind } {
  const [model, override] = entry.trim().split("@");
  if (override === "text" || override === "multimodal") return { model, kind: override };
  const multimodal = /^qwen4|^qwen3\.([5-9]|\d{2})|(^|-)vl(-|$)|omni|^qvq/i.test(model);
  return { model, kind: multimodal ? "multimodal" : "text" };
}

export const MAX_OUTPUT_TOKENS = 8192;

/** The only search options we ever send. "max" with enable_search is free during the promotion. */
export const SEARCH_OPTIONS = {
  search_strategy: "max",
  forced_search: true,
  enable_source: true,
} as const;

export interface RequestOptions {
  /**
   * true sends enable_thinking: false. Qwen3.5 and later (Qwen4 too) think by default, and
   * thinking counts as output tokens. Docs: https://help.aliyun.com/en/model-studio/deep-thinking
   * Used by npm run qualify and npm run test:ai only.
   */
  noThinking?: boolean;
  maxOutputTokens?: number;
  /** Give up on the call after this long (default 5 minutes). Not sent to the API. */
  timeoutMs?: number;
}

/** Request body. With search: enable_search + SEARCH_OPTIONS. Without: no search at all. */
export function buildRequestBody(
  kind: EndpointKind,
  model: string,
  prompt: string,
  search: boolean,
  options: RequestOptions = {},
): Record<string, unknown> {
  const content = kind === "multimodal" ? [{ text: prompt }] : prompt;
  const parameters: Record<string, unknown> = {
    incremental_output: true,
    max_tokens: options.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
    ...(options.noThinking ? { enable_thinking: false } : {}),
    ...(kind === "text" ? { result_format: "message" } : {}),
    ...(search ? { enable_search: true, search_options: { ...SEARCH_OPTIONS } } : { enable_search: false }),
  };
  const body = { model, input: { messages: [{ role: "user", content }] }, parameters };
  assertFreeRequest(body);
  return body;
}

export interface SearchResult {
  url: string;
  title: string | null;
  siteName: string | null;
}

export interface ParsedAnswer {
  text: string;
  searchResults: SearchResult[];
  /** usage.plugins.search.count, or null when absent. */
  searchCount: number | null;
  tokens: { input: number; output: number; total: number };
}

export class DashScopeError extends Error {
  status: number;
  code: string | null;
  requestId: string | null;
  constructor(status: number, code: string | null, message: string, requestId: string | null) {
    super(`HTTP ${status}${code ? ` ${code}` : ""}: ${message}${requestId ? ` (request ${requestId})` : ""}`);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export const FREE_TIER_ONLY = "AllocationQuota.FreeTierOnly";

export function isFreeTierOnly(error: unknown): boolean {
  return error instanceof DashScopeError && error.code === FREE_TIER_ONLY;
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => (isPlainObject(part) && typeof part.text === "string" ? part.text : "")).join("");
  }
  return "";
}

function chunkErrorCode(chunk: Record<string, unknown>): { code: string; message: string; requestId: string | null } | null {
  if (typeof chunk.code === "string" && chunk.code && !isPlainObject(chunk.output)) {
    return {
      code: chunk.code,
      message: typeof chunk.message === "string" ? chunk.message : "",
      requestId: typeof chunk.request_id === "string" ? chunk.request_id : null,
    };
  }
  return null;
}

/**
 * Parses a response body: server-sent events ("data:{...}" lines, incremental output) or a
 * single JSON object. Text pieces are joined; search results and usage come from the last
 * chunk that has them. Throws DashScopeError for an error body or error event.
 */
export function parseResponseBody(status: number, body: string): ParsedAnswer {
  const trimmed = body.trim();
  const chunks: Record<string, unknown>[] = [];
  let sseStatus: number | null = null;

  if (trimmed.startsWith("{")) {
    try {
      const value: unknown = JSON.parse(trimmed);
      if (isPlainObject(value)) chunks.push(value);
    } catch {
      throw new DashScopeError(status, null, `unreadable response: ${trimmed.slice(0, 200)}`, null);
    }
  } else {
    for (const line of body.split(/\r?\n/)) {
      const statusLine = line.match(/^:HTTP_STATUS\/(\d+)/);
      if (statusLine) sseStatus = Number(statusLine[1]);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const value: unknown = JSON.parse(data);
        if (isPlainObject(value)) chunks.push(value);
      } catch {
        // Ignore a broken event line; the final answer is checked as JSON later anyway.
      }
    }
  }

  for (const chunk of chunks) {
    const err = chunkErrorCode(chunk);
    if (err) throw new DashScopeError(sseStatus ?? status, err.code, err.message, err.requestId);
  }
  if (status !== 200 || (sseStatus !== null && sseStatus !== 200)) {
    throw new DashScopeError(sseStatus ?? status, null, trimmed.slice(0, 300) || "no body", null);
  }
  if (chunks.length === 0) throw new DashScopeError(status, null, "empty response", null);

  let text = "";
  let searchResults: SearchResult[] = [];
  let searchCount: number | null = null;
  let tokens = { input: 0, output: 0, total: 0 };

  for (const chunk of chunks) {
    const output = isPlainObject(chunk.output) ? chunk.output : {};
    const choices = Array.isArray(output.choices) ? output.choices : [];
    for (const choice of choices) {
      if (isPlainObject(choice) && isPlainObject(choice.message)) text += contentText(choice.message.content);
    }
    if (typeof output.text === "string") text += output.text;

    const info = isPlainObject(output.search_info) ? output.search_info : null;
    if (info && Array.isArray(info.search_results) && info.search_results.length > 0) {
      searchResults = info.search_results
        .filter(isPlainObject)
        .filter((r) => typeof r.url === "string" && r.url.trim() !== "")
        .map((r) => ({
          url: String(r.url).trim(),
          title: typeof r.title === "string" ? r.title : null,
          siteName: typeof r.site_name === "string" ? r.site_name : null,
        }));
    }

    const usage = isPlainObject(chunk.usage) ? chunk.usage : null;
    if (usage) {
      const n = (v: unknown) => (typeof v === "number" ? v : 0);
      const input = n(usage.input_tokens);
      const outputTokens = n(usage.output_tokens);
      tokens = { input, output: outputTokens, total: n(usage.total_tokens) || input + outputTokens };
      const plugins = isPlainObject(usage.plugins) ? usage.plugins : null;
      const search = plugins && isPlainObject(plugins.search) ? plugins.search : null;
      if (search && typeof search.count === "number") searchCount = search.count;
    }
  }

  // Duplicate URLs are listed once.
  const seen = new Set<string>();
  searchResults = searchResults.filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
  return { text, searchResults, searchCount, tokens };
}
