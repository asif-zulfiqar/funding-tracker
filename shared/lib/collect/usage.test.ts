import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { combineUsage, loadUsageFile, modelBlockReason, pickModel, saveUsageFile, type ModelUsage } from "./usage.ts";

const u = (tokens: number, exhausted = false): ModelUsage => ({ tokens, searches: 0, exhausted });

test("pickModel takes the first model that is not used up and is under the token limit", () => {
  const usage = new Map([
    ["a", u(900_000)],
    ["b", u(10, true)],
    ["c", u(899_999)],
  ]);
  const of = (m: string) => usage.get(m) ?? u(0);
  assert.equal(pickModel(["a", "b", "c", "d"], of, 900_000), "c");
  assert.equal(pickModel(["a", "b"], of, 900_000), null);
  assert.equal(pickModel(["a"], of, 1_000_000), "a");
});

test("modelBlockReason names the reason", () => {
  assert.match(modelBlockReason(u(0, true), 10) ?? "", /FreeTierOnly/);
  assert.match(modelBlockReason(u(10), 10) ?? "", /max-tokens/);
  assert.equal(modelBlockReason(u(9), 10), null);
});

test("combineUsage adds database and test-file use", () => {
  assert.deepEqual(combineUsage({ tokens: 5, searches: 1, exhausted: false }, { tokens: 7, searches: 2, exhausted: true }), {
    tokens: 12,
    searches: 3,
    exhausted: true,
  });
  assert.deepEqual(combineUsage(undefined, undefined), { tokens: 0, searches: 0, exhausted: false });
});

test("the test usage file survives a save and load", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "usage-"));
  const file = path.join(dir, "sub", "usage.json");
  try {
    assert.equal((await loadUsageFile(file)).size, 0);
    await saveUsageFile(new Map([["qwen4-max", { tokens: 1234, searches: 3, exhausted: true }]]), file);
    assert.deepEqual(await loadUsageFile(file), new Map([["qwen4-max", { tokens: 1234, searches: 3, exhausted: true }]]));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
