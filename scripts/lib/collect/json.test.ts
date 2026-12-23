import assert from "node:assert/strict";
import { test } from "node:test";
import { parseItemsJson } from "./json.ts";

test("accepts a JSON object with an items array", () => {
  const r = parseItemsJson('{"items":[{"name":"A"}]}');
  assert.deepEqual(r, { ok: true, items: [{ name: "A" }] });
});

test("accepts an empty items array", () => {
  assert.deepEqual(parseItemsJson(' {"items": []} \n'), { ok: true, items: [] });
});

test("tolerates one ```json fence around the whole answer", () => {
  const r = parseItemsJson('```json\n{"items":[1]}\n```');
  assert.deepEqual(r, { ok: true, items: [1] });
});

for (const [name, text] of [
  ["prose around the JSON", 'Here are the results: {"items":[]}'],
  ["truncated JSON", '{"items":[{"name":"A"'],
  ["a top-level array", '[{"name":"A"}]'],
  ["no items key", '{"results":[]}'],
  ["items that is not an array", '{"items":{"name":"A"}}'],
  ["an empty answer", "   "],
  ["the word null", "null"],
] as const) {
  test(`rejects ${name}`, () => {
    const r = parseItemsJson(text);
    assert.equal(r.ok, false);
  });
}
