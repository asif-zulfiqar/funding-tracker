// Reads the model's JSON answer. Every task asks for {"items": [...]}.

export type ParseResult = { ok: true; items: unknown[] } | { ok: false; error: string };

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parses {"items": [...]}. A single ```json code fence around the whole answer is
 * tolerated; any other text around the JSON makes it invalid.
 */
export function parseItemsJson(text: string): ParseResult {
  let body = text.trim();
  const fence = body.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) body = fence[1].trim();
  if (body === "") return { ok: false, error: "empty answer" };

  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch (error) {
    return { ok: false, error: `not valid JSON (${(error as Error).message})` };
  }
  if (!isPlainObject(value)) return { ok: false, error: "top level is not a JSON object" };
  if (!Array.isArray(value.items)) return { ok: false, error: 'no "items" array' };
  return { ok: true, items: value.items };
}
