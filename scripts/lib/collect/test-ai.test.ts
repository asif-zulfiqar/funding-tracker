// npm run test:ai against a fake local API. No real API is called.

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { askModel, type AiConfig } from "../../../shared/lib/collect/ai.ts";
import { DashScopeError } from "../../../shared/lib/collect/dashscope.ts";
import { explainAiError, TEST_PROMPT, testModel, type TestDeps } from "./test-ai.ts";
import { averageTokens } from "../../../shared/lib/collect/usage.ts";

let server: Server;
let config: AiConfig;
const bodies: { model: string; input: unknown; parameters: Record<string, unknown> }[] = [];

before(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const body = JSON.parse(raw);
      bodies.push(body);
      if (body.model === "made-up-used") {
        res.writeHead(403).end('{"code":"AllocationQuota.FreeTierOnly","message":"The free tier of the model has been exhausted."}');
      } else {
        res.writeHead(200).end('{"output":{"choices":[{"message":{"content":"OK"}}]},"usage":{"input_tokens":12,"output_tokens":1,"total_tokens":13}}');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  config = { apiKey: "made-up-key", baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`, models: [] };
});

after(() => {
  server.closeAllConnections();
  server.close();
});

const recorded: unknown[] = [];
const deps = (over: Partial<TestDeps> = {}): TestDeps => ({
  ask: (entry) => askModel(config, entry, TEST_PROMPT, false, { noThinking: true, maxOutputTokens: 16 }),
  record: async (...args) => void recorded.push(args),
  redact: (t) => t.replaceAll("made-up-key", "[redacted]"),
  ...over,
});

test("a working model: OK, tokens recorded, search and thinking off", async () => {
  recorded.length = 0;
  const r = await testModel("made-up-model", deps());
  assert.deepEqual([r.ok, r.tokens, r.reason], [true, 13, null]);
  assert.deepEqual(recorded, [["made-up-model", 13, false]]);
  const sent = bodies.at(-1)!;
  assert.deepEqual([sent.parameters.enable_search, sent.parameters.enable_thinking, sent.parameters.search_options], [false, false, undefined]);
});

test("free quota finished: FAILED and marked used up", async () => {
  recorded.length = 0;
  const r = await testModel("made-up-used", deps());
  assert.equal(r.ok, false);
  assert.match(r.reason ?? "", /^free quota finished/);
  assert.deepEqual(recorded, [["made-up-used", 0, true]]);
});

test("an empty answer fails; the key is never in the reason; a saving error is not the model's", async () => {
  const empty = await testModel("m", deps({ ask: async () => ({ text: " ", sources: [], searches: 0, tokens: { input: 1, output: 16, total: 17 } }) }));
  assert.deepEqual([empty.ok, empty.tokens], [false, 17]);
  const leaked = await testModel("m", deps({ ask: async () => { throw new Error("bad made-up-key here"); } }));
  assert.doesNotMatch(leaked.reason ?? "", /made-up-key/);
  await assert.rejects(testModel("made-up-model", deps({ record: async () => { throw new Error("save db_ai_usage: down"); } })), /save db_ai_usage/);
});

test("each failure gets a clear reason", () => {
  const api = (status: number, code: string | null, message: string) => explainAiError(new DashScopeError(status, code, message, null));
  assert.match(api(401, "InvalidApiKey", "Invalid API-key provided."), /^wrong key/);
  assert.match(api(404, "ModelNotFound", "Model not exist."), /^wrong model name/);
  assert.match(api(400, "InvalidParameter", "Model not exist."), /^wrong model name/);
  assert.match(api(400, "InvalidParameter", "url error, please check url!"), /^wrong endpoint/);
  assert.match(api(400, "InvalidParameter", "The value of enable_thinking must be true."), /thinking turned off/);
  assert.match(api(403, "Model.AccessDenied", "Model access denied."), /no access to the model/);
  assert.match(api(404, null, "<html>Not Found</html>"), /^wrong region or URL/);
  assert.match(api(429, "Throttling.AllocationQuota", "Allocated quota exceeded"), /^too many requests/);
  assert.match(api(500, "InternalError", "oops"), /Alibaba Cloud had an error/);
  const net = (code: string) => explainAiError(new TypeError("fetch failed", { cause: Object.assign(new Error("x"), { code }) }));
  assert.match(net("ENOTFOUND"), /^wrong region or URL/);
  assert.equal(net("ECONNREFUSED"), "network: could not connect (ECONNREFUSED)");
  assert.equal(explainAiError(new DOMException("timed out", "TimeoutError")), "network: no answer in time");
});

test("average tokens per call", () => {
  const totals = { searchCalls: 0, plainCalls: 2, inputTokens: 7001, outputTokens: 600, totalTokens: 7601 };
  assert.deepEqual(averageTokens(totals), { input: 3501, output: 300, total: 3801 });
  assert.equal(averageTokens({ ...totals, plainCalls: 0 }), null);
});
