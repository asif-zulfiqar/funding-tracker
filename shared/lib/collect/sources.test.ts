import assert from "node:assert/strict";
import { test } from "node:test";
import { parseResponseBody } from "./dashscope.ts";
import { buildSourceSet, isInSources, normalizeUrl } from "./sources.ts";

// Sources come from output.search_info.search_results in the DashScope answer.
const answer = parseResponseBody(
  200,
  JSON.stringify({
    output: {
      choices: [{ message: { role: "assistant", content: [{ text: '{"items":[]}' }] }, finish_reason: "stop" }],
      search_info: {
        search_results: [
          { index: 1, title: "Acme raises seed", url: "https://www.example.com/news/acme-raises-seed", site_name: "Example" },
          { index: 2, title: "Acme", url: "https://magnitt.com/news/acme" },
        ],
      },
    },
    usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
  }),
);
const sources = buildSourceSet(answer.searchResults.map((r) => r.url));

test("isInSources accepts the same URL with small differences", () => {
  for (const url of [
    "https://www.example.com/news/acme-raises-seed",
    "http://example.com/news/acme-raises-seed/",
    "https://EXAMPLE.com/news/acme-raises-seed?utm_source=x#top",
    "https://magnitt.com/news/acme",
  ]) {
    assert.equal(isInSources(url, sources), true, url);
  }
});

test("isInSources rejects URLs that were not in the search results", () => {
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

test("isInSources rejects everything when search returned no results", () => {
  assert.equal(isInSources("https://example.com/a", buildSourceSet([])), false);
});

test("normalizeUrl keeps meaningful query parameters and refuses non-web URLs", () => {
  assert.notEqual(normalizeUrl("https://a.com/p?id=1"), normalizeUrl("https://a.com/p?id=2"));
  assert.equal(normalizeUrl("mailto:someone@example.com"), null);
});
