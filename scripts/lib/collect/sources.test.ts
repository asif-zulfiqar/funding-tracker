import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSourceSet,
  countSearches,
  extractSources,
  isInSources,
  normalizeUrl,
  readOutputText,
  readTokenUsage,
} from "./sources.ts";

// Shaped like the Model Studio Responses example: reasoning, web_search_call, message.
const response = {
  output: [
    { type: "reasoning", content: [{ type: "reasoning_text", text: "..." }] },
    {
      type: "web_search_call",
      id: "ws_1",
      status: "completed",
      action: {
        type: "search",
        query: "uae voice ai seed",
        sources: [
          { type: "url", url: "https://www.example.com/news/acme-raises-seed" },
          { type: "url", url: "https://magnitt.com/news/acme" },
          { type: "url", url: "https://www.example.com/news/acme-raises-seed" },
          { type: "url" },
          "not an object",
        ],
      },
    },
    { type: "web_search_call", action: { type: "search", sources: [{ type: "url", url: "https://wamda.com/x" }] } },
    { type: "web_search_call", action: { type: "open_page" } },
    { type: "message", content: [{ type: "output_text", text: '{"items":' }, { type: "output_text", text: "[]}" }] },
  ],
  tool_usage: { web_search: { num_requests: 2 } },
  usage: { input_tokens: 1200, output_tokens: 300, total_tokens: 1500 },
};

test("extractSources reads every web_search_call's action.sources, without duplicates", () => {
  assert.deepEqual(extractSources(response.output), [
    "https://www.example.com/news/acme-raises-seed",
    "https://magnitt.com/news/acme",
    "https://wamda.com/x",
  ]);
});

test("extractSources returns nothing for a missing or odd output", () => {
  assert.deepEqual(extractSources(undefined), []);
  assert.deepEqual(extractSources([{ type: "message" }]), []);
});

test("isInSources accepts the same URL with small differences", () => {
  const sources = buildSourceSet(extractSources(response.output));
  for (const url of [
    "https://www.example.com/news/acme-raises-seed",
    "http://example.com/news/acme-raises-seed/",
    "https://EXAMPLE.com/news/acme-raises-seed?utm_source=x#top",
  ]) {
    assert.equal(isInSources(url, sources), true, url);
  }
});

test("isInSources rejects URLs that were not returned by the search", () => {
  const sources = buildSourceSet(extractSources(response.output));
  for (const url of [
    "https://example.com/news/acme-raises-seed-2",
    "https://example.com/news",
    "https://example.com/news/acme-raises-seed?id=2",
    "https://other.com/news/acme-raises-seed",
    "ftp://example.com/news/acme-raises-seed",
    "not a url",
  ]) {
    assert.equal(isInSources(url, sources), false, url);
  }
});

test("isInSources rejects everything when search returned no sources", () => {
  assert.equal(isInSources("https://example.com/a", buildSourceSet([])), false);
});

test("normalizeUrl keeps meaningful query parameters", () => {
  assert.notEqual(normalizeUrl("https://a.com/p?id=1"), normalizeUrl("https://a.com/p?id=2"));
  assert.equal(normalizeUrl("mailto:someone@example.com"), null);
});

test("countSearches prefers tool_usage, then usage.x_tools, then counts search items", () => {
  assert.equal(countSearches(response), 2);
  assert.equal(countSearches({ usage: { x_tools: { web_search: { count: 5 } } } }), 5);
  assert.equal(countSearches({ output: response.output }), 3);
  assert.equal(countSearches(null), 0);
});

test("readOutputText joins output_text parts when output_text is absent", () => {
  assert.equal(readOutputText(response), '{"items":[]}');
  assert.equal(readOutputText({ output_text: '{"items":[1]}' }), '{"items":[1]}');
});

test("readTokenUsage reads usage", () => {
  assert.deepEqual(readTokenUsage(response), { input: 1200, output: 300, total: 1500 });
  assert.deepEqual(readTokenUsage({}), { input: 0, output: 0, total: 0 });
});
