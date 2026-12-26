import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildRequestBody,
  DashScopeError,
  FREE_TIER_ONLY,
  isFreeTierOnly,
  parseResponseBody,
  resolveModel,
} from "./dashscope.ts";

describe("resolveModel", () => {
  test("qwen4-max uses the multimodal endpoint (as in the docs)", () => {
    assert.deepEqual(resolveModel("qwen4-max"), { model: "qwen4-max", kind: "multimodal" });
  });
  test("newer multimodal families use the multimodal endpoint", () => {
    for (const m of ["qwen3.5-plus", "qwen3.6-flash", "qwen3.8-max", "qwen-vl-max", "qwen3.5-omni-plus"]) {
      assert.equal(resolveModel(m).kind, "multimodal", m);
    }
  });
  test("older text models use the text-generation endpoint", () => {
    for (const m of ["qwen-max", "qwen-plus", "qwen-flash", "qwen3-235b-a22b", "deepseek-v4-flash-0731"]) {
      assert.equal(resolveModel(m).kind, "text", m);
    }
  });
  test("an @text or @multimodal suffix overrides the guess", () => {
    assert.deepEqual(resolveModel(" qwen4-max@text "), { model: "qwen4-max", kind: "text" });
    assert.deepEqual(resolveModel("qwen-plus@multimodal"), { model: "qwen-plus", kind: "multimodal" });
  });
});

describe("buildRequestBody", () => {
  test("search requests use enable_search with strategy max, forced_search and enable_source", () => {
    const body = buildRequestBody("multimodal", "qwen4-max", "hi", true) as {
      input: { messages: { content: unknown }[] };
      parameters: Record<string, unknown>;
    };
    assert.deepEqual(body.input.messages[0].content, [{ text: "hi" }]);
    assert.equal(body.parameters.enable_search, true);
    assert.deepEqual(body.parameters.search_options, {
      search_strategy: "max",
      forced_search: true,
      enable_source: true,
    });
  });

  test("text-generation requests send plain string content and result_format message", () => {
    const body = buildRequestBody("text", "qwen-plus", "hi", true) as {
      input: { messages: { content: unknown }[] };
      parameters: Record<string, unknown>;
    };
    assert.equal(body.input.messages[0].content, "hi");
    assert.equal(body.parameters.result_format, "message");
  });

  test("thinking is turned off only when asked", () => {
    for (const kind of ["text", "multimodal"] as const) {
      const off = buildRequestBody(kind, "qwen4-max", "hi", false, { noThinking: true, maxOutputTokens: 16 }) as { parameters: Record<string, unknown> };
      assert.deepEqual([off.parameters.enable_thinking, off.parameters.max_tokens, off.parameters.enable_search], [false, 16, false]);
      const other = buildRequestBody(kind, "qwen4-max", "hi", true) as { parameters: Record<string, unknown> };
      assert.equal("enable_thinking" in other.parameters, false);
    }
  });

  test("format-fix requests turn search off", () => {
    const body = buildRequestBody("multimodal", "qwen4-max", "fix", false) as { parameters: Record<string, unknown> };
    assert.equal(body.parameters.enable_search, false);
    assert.equal(body.parameters.search_options, undefined);
  });
});

describe("parseResponseBody", () => {
  const sse = [
    "id:1",
    "event:result",
    ":HTTP_STATUS/200",
    'data:{"output":{"choices":[{"message":{"content":"","role":"assistant"},"finish_reason":"null"}],"search_info":{"search_results":[{"index":1,"title":"A","url":"https://a.com/1","site_name":"A"},{"index":2,"title":"B","url":"https://b.com/2"}]}},"usage":{"input_tokens":900,"output_tokens":0,"total_tokens":900}}',
    "",
    "id:2",
    "event:result",
    ":HTTP_STATUS/200",
    'data:{"output":{"choices":[{"message":{"content":[{"text":"{\\"items\\":"}],"role":"assistant"},"finish_reason":"null"}]},"usage":{"input_tokens":900,"output_tokens":3,"total_tokens":903}}',
    "",
    "id:3",
    "event:result",
    ":HTTP_STATUS/200",
    'data:{"output":{"choices":[{"message":{"content":[{"text":"[]}"}],"role":"assistant"},"finish_reason":"stop"}],"search_info":{"search_results":[]}},"usage":{"input_tokens":900,"output_tokens":6,"total_tokens":906,"plugins":{"search":{"count":1,"strategy":"max"}}}}',
    "",
  ].join("\n");

  test("joins incremental text, keeps the search results and the final usage", () => {
    const r = parseResponseBody(200, sse);
    assert.equal(r.text, '{"items":[]}');
    assert.deepEqual(r.searchResults.map((s) => s.url), ["https://a.com/1", "https://b.com/2"]);
    assert.equal(r.searchCount, 1);
    assert.deepEqual(r.tokens, { input: 900, output: 6, total: 906 });
  });

  test("reads a single JSON (non-streamed) answer", () => {
    const r = parseResponseBody(
      200,
      '{"output":{"choices":[{"message":{"content":"{\\"items\\":[1]}"}}]},"usage":{"input_tokens":1,"output_tokens":2}}',
    );
    assert.equal(r.text, '{"items":[1]}');
    assert.deepEqual(r.tokens, { input: 1, output: 2, total: 3 });
    assert.equal(r.searchCount, null);
  });

  test("HTTP 403 AllocationQuota.FreeTierOnly becomes a FreeTierOnly error", () => {
    const body = `{"code":"${FREE_TIER_ONLY}","message":"The free tier of the model has been exhausted.","request_id":"r1"}`;
    assert.throws(
      () => parseResponseBody(403, body),
      (e: unknown) => e instanceof DashScopeError && e.status === 403 && isFreeTierOnly(e),
    );
  });

  test("an error event inside the stream is thrown", () => {
    const body = ':HTTP_STATUS/400\ndata:{"code":"DataInspectionFailed","message":"Output data may contain inappropriate content.","request_id":"r2"}\n';
    assert.throws(
      () => parseResponseBody(200, body),
      (e: unknown) => e instanceof DashScopeError && e.code === "DataInspectionFailed" && !isFreeTierOnly(e),
    );
  });

  test("other HTTP errors and empty bodies are thrown", () => {
    assert.throws(() => parseResponseBody(500, "Internal error"), DashScopeError);
    assert.throws(() => parseResponseBody(200, ""), DashScopeError);
  });
});
