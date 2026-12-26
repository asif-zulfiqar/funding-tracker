// npm run test:ai: one tiny call per model, and a clear reason when it fails. The call and the
// saving of token use are passed in, so tests use a fake server only.

import type { AiAnswer } from "../../../shared/lib/collect/ai.ts";
import { DashScopeError, isFreeTierOnly } from "../../../shared/lib/collect/dashscope.ts";

export const TEST_PROMPT = "Reply with OK";

export interface ModelTest {
  entry: string;
  ok: boolean;
  ms: number;
  tokens: number;
  /** Why it failed; null when OK. */
  reason: string | null;
}

const NETWORK_CODES = /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_|CERT_|ERR_TLS|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO)/;

/** The cause in plain words. The caller removes keys from the original error text. */
export function explainAiError(error: unknown): string {
  if (isFreeTierOnly(error)) return "free quota finished (AllocationQuota.FreeTierOnly)";
  if (error instanceof DashScopeError) {
    const code = error.code ?? "";
    const text = `${code} ${error.message}`;
    if (error.status === 401 || /InvalidApiKey/i.test(code)) return "wrong key: AI_API_KEY is not valid, or it was made in another region than AI_BASE_URL";
    if (/enable_thinking|thinking/i.test(error.message)) return "this model does not accept thinking turned off; remove it from AI_MODELS";
    if (/url error/i.test(error.message)) return "wrong endpoint for this model: add @text or @multimodal to its name in AI_MODELS";
    if (/ModelNotFound|model[^.]{0,80}(not exist|not found)/i.test(text)) return "wrong model name, or the model is not offered in this region";
    if (/Unpurchased/i.test(code)) return "Model Studio is not activated for this account in this region";
    if (/Arrearage/i.test(code)) return "the Alibaba Cloud account is overdue or not in good standing";
    if (/AccessDenied/i.test(code)) return "this key or its workspace has no access to the model";
    if (error.status === 429) return "too many requests right now; try again in a minute";
    if (error.status === 404) return "wrong region or URL: AI_BASE_URL has no such address";
    if (error.status >= 500) return "Alibaba Cloud had an error; try again later";
    return "the API refused the request";
  }
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") return "network: no answer in time";
    const cause = error.cause as { code?: unknown } | undefined;
    const code = typeof cause?.code === "string" ? cause.code : "";
    if (code === "ENOTFOUND") return "wrong region or URL: the host in AI_BASE_URL was not found (or there is no internet connection)";
    if (NETWORK_CODES.test(code) || error.message === "fetch failed") return `network: could not connect${code ? ` (${code})` : ""}`;
  }
  return "unexpected error";
}

export interface TestDeps {
  ask: (entry: string) => Promise<AiAnswer>;
  /** Saves the use of one call; an error here stops the test (it is not the model's fault). */
  record: (entry: string, tokens: number, exhausted: boolean) => Promise<void>;
  /** Removes keys from error text. */
  redact: (text: string) => string;
  now?: () => number;
}

export async function testModel(entry: string, deps: TestDeps): Promise<ModelTest> {
  const now = deps.now ?? Date.now;
  const started = now();
  let answer: AiAnswer;
  try {
    answer = await deps.ask(entry);
  } catch (error) {
    const ms = now() - started;
    if (isFreeTierOnly(error)) await deps.record(entry, 0, true);
    const detail = deps.redact(error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 300);
    return { entry, ok: false, ms, tokens: 0, reason: `${explainAiError(error)}. Details: ${detail}` };
  }
  const ms = now() - started;
  await deps.record(entry, answer.tokens.total, false);
  const empty = answer.text.trim() === "";
  return { entry, ok: !empty, ms, tokens: answer.tokens.total, reason: empty ? "the model answered with no text (it may be a model that always thinks)" : null };
}
