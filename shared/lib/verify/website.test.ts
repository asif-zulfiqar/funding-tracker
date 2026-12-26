import assert from "node:assert/strict";
import { test } from "node:test";
import { pickWebsite, siteRoot, websiteRejection } from "./website.ts";

test("website rejection: directories, news, Crunchbase, LinkedIn and social sites are never a firm's website", () => {
  for (const url of [
    "https://www.crunchbase.com/organization/sarmayacar",
    "https://linkedin.com/company/sarmayacar",
    "https://pk.linkedin.com/company/x",
    "https://www.finsmes.com/2026/11/x.html",
    "https://techcrunch.com/2026/x",
    "https://www.magnitt.com/investors/x",
    "https://tracxn.com/d/x",
    "https://twitter.com/x",
    "https://en.wikipedia.org/wiki/X",
    "https://dailytimes.news-media.com/",
    "https://startup-news.example.com/",
    "https://vc-directory.example.org/",
    "http://192.168.1.10/",
    "mailto:hello@fund.example",
  ]) {
    assert.notEqual(websiteRejection(url), null, url);
  }
  assert.equal(websiteRejection(null), "no website");
});

test("website rejection: a firm's own domain is accepted", () => {
  for (const url of ["https://sarmayacar.com/", "https://www.indusvalleycapital.com/about", "https://beco.vc", "https://raed.vc/en"]) {
    assert.equal(websiteRejection(url), null, url);
  }
  assert.equal(siteRoot("https://www.beco.vc/en/about?x=1"), "https://www.beco.vc/");
});

test("website rejection: ycombinator.com only for Y Combinator itself", () => {
  for (const name of ["Y Combinator", "YCombinator", "Y Combinator, LLC", "Y Combinator (YC)"]) {
    assert.equal(websiteRejection("https://www.ycombinator.com/", name), null, name);
  }
  for (const name of ["Fund Example", "Y Combinator Alumni Fund", "", null]) {
    assert.match(websiteRejection("https://www.ycombinator.com/", name) ?? "", /directory/, String(name));
  }
  assert.notEqual(websiteRejection("https://news.ycombinator.com/", "Y Combinator"), null);
  assert.notEqual(websiteRejection("https://www.linkedin.com/company/y-combinator", "Y Combinator"), null);
  const results = ["https://www.ycombinator.com/about"];
  assert.equal(pickWebsite([{ website: "https://www.ycombinator.com" }], results, "Y Combinator").website, "https://www.ycombinator.com/");
  assert.equal(pickWebsite([{ website: "https://www.ycombinator.com" }], results, "Fund Example").website, null);
});

test("pickWebsite: the site must be among the same search's results and not a rejected host", () => {
  const results = ["https://www.crunchbase.com/organization/fund-a", "https://news.example.com/a", "https://www.funda.vc/about"];
  assert.deepEqual(pickWebsite([{ website: "https://funda.vc", source_url: "https://www.funda.vc/about" }], results), {
    website: "https://funda.vc/",
    source: "https://www.funda.vc/about",
  });
  // Not among the results: refused, even if it looks right.
  const notFound = pickWebsite([{ website: "https://fundb.vc" }], results);
  assert.equal(notFound.website, null);
  assert.match(notFound.website === null ? notFound.reason : "", /not among the search results/);
  // Crunchbase in the results is still not a website.
  const rejected = pickWebsite([{ website: "https://www.crunchbase.com/organization/fund-a" }], results);
  assert.match(rejected.website === null ? rejected.reason : "", /crunchbase\.com/);
  assert.equal(pickWebsite([], results).website, null);
});
