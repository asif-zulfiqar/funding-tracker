import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildRequestBody } from "../../../shared/lib/collect/dashscope.ts";
import { assertFreeRequest, checkBaseUrl, isPastFreeCutoff } from "../../../shared/lib/collect/guards.ts";
import { buildFixPrompt, buildTaskPrompt } from "./prompts.ts";
import { buildTasks, lookbackPeriod } from "./tasks.ts";

describe("no paid search in any request", () => {
  const today = new Date("2026-12-24T10:00:00Z");
  const lookback = lookbackPeriod(today);

  // Every request the script can send: every task prompt and the fix prompt, on both
  // endpoints, with and without search.
  const bodies: unknown[] = [];
  for (const task of buildTasks(today)) {
    for (const kind of ["text", "multimodal"] as const) {
      bodies.push(buildRequestBody(kind, "qwen4-max", buildTaskPrompt(task, lookback), true));
      bodies.push(buildRequestBody(kind, "qwen4-max", buildFixPrompt(task.kind, "x"), false));
    }
  }

  test("no request contains agent, agent_max, a tools list or the web_search tool", () => {
    for (const body of bodies) {
      const json = JSON.stringify(body);
      assert.doesNotMatch(json, /"agent"|"agent_max"/);
      assert.doesNotMatch(json, /"tools"\s*:/);
      assert.doesNotMatch(json, /"web_search"/);
      assert.doesNotMatch(json, /"search_strategy":"(?!max")/);
    }
  });

  test("every search request uses strategy max", () => {
    const strategies = new Set(
      bodies
        .map((b) => (b as { parameters: { search_options?: { search_strategy?: string } } }).parameters.search_options?.search_strategy)
        .filter(Boolean),
    );
    assert.deepEqual([...strategies], ["max"]);
  });

  test("assertFreeRequest refuses paid strategies and the web_search tool", () => {
    const paid = [
      { parameters: { enable_search: true, search_options: { search_strategy: "agent" } } },
      { parameters: { enable_search: true, search_options: { search_strategy: "agent_max" } } },
      { parameters: { search_options: { search_strategy: "something_else" } } },
      { tools: [{ type: "web_search" }] },
      { parameters: { tools: [] } },
      { input: { messages: [{ role: "user", content: [{ type: "web_search" }] }] } },
    ];
    for (const body of paid) assert.throws(() => assertFreeRequest(body), /could be paid/, JSON.stringify(body));
  });

  test("assertFreeRequest allows the words inside prompt text", () => {
    assert.doesNotThrow(() =>
      assertFreeRequest({ input: { messages: [{ content: "Find voice agent startups, not the web_search tool or agent_max" }] } }),
    );
  });
});

describe("free period cutoff", () => {
  test("runs before 9 January 2027 (UTC+8)", () => {
    assert.equal(isPastFreeCutoff(new Date("2026-12-24T00:00:00Z")), false);
    assert.equal(isPastFreeCutoff(new Date("2027-01-08T15:59:59Z")), false); // 23:59:59 on 8 Jan, UTC+8
  });
  test("refuses from 9 January 2027 00:00 UTC+8", () => {
    assert.equal(isPastFreeCutoff(new Date("2027-01-08T16:00:00Z")), true);
    assert.equal(isPastFreeCutoff(new Date("2027-01-10T00:00:00Z")), true);
    assert.equal(isPastFreeCutoff(new Date("2027-06-01T00:00:00Z")), true);
  });
});

describe("checkBaseUrl", () => {
  test("accepts URLs ending in /api/v1", () => {
    assert.equal(checkBaseUrl("https://dashscope-intl.aliyuncs.com/api/v1"), null);
    assert.equal(checkBaseUrl("https://ws-1.ap-southeast-1.maas.aliyuncs.com/api/v1/"), null);
  });
  test("explains the fix for the OpenAI-compatible URL", () => {
    assert.match(checkBaseUrl("https://ws-1.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1") ?? "", /Replace \/compatible-mode\/v1 with \/api\/v1/);
  });
  test("rejects other paths, bad URLs and empty values", () => {
    assert.match(checkBaseUrl("https://dashscope.aliyuncs.com/") ?? "", /must end with \/api\/v1/);
    assert.notEqual(checkBaseUrl("not a url"), null);
    assert.notEqual(checkBaseUrl(""), null);
    assert.notEqual(checkBaseUrl(undefined), null);
  });
});
