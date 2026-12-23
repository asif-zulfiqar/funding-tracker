import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanWebsite } from "./websites.ts";

const site = (cell: string) => {
  const r = cleanWebsite(cell);
  return r.ok ? r.website : r.reason;
};

test("cleanWebsite: adds https://, lower-cases the host and keeps only the site root", () => {
  assert.equal(site("WWW.ALPHA-VC.EXAMPLE"), "https://www.alpha-vc.example/");
  assert.equal(site("HTTP://WWW.BETA.EXAMPLE/team?x=1"), "http://www.beta.example/");
  assert.equal(site("gamma.vc/"), "https://gamma.vc/");
});

test("cleanWebsite: several values in one cell, the first usable host wins", () => {
  assert.equal(site("https://a-fund.example; https://b-fund.example"), "https://a-fund.example/");
  assert.equal(site("a-fund.example, @afund"), "https://a-fund.example/");
  assert.equal(site("http://twitter.com/delta_vc; http://linkedin.com/company/delta/; http://delta.vc"), "http://delta.vc/");
  assert.equal(site("HTTPS://WWW.PARENT.EXAMPLE (WEBSITE FOR PARENT CO., THE OWNER OF FUND LLC)"), "https://www.parent.example/");
});

test("cleanWebsite: never an email, handle, profile page, social or directory site", () => {
  const social = "only email, social or directory addresses";
  assert.equal(site("partner@fund.example"), social);
  assert.equal(site("https://partner@fund.example"), social);
  assert.equal(site("mailto:partner@fund.example"), social);
  assert.equal(site("@fundhandle"), social);
  assert.equal(site("https://medium.com/@fund"), social);
  assert.equal(site("https://www.threads.net/@fund"), social);
  assert.equal(site("https://x.com/fund"), social);
  assert.equal(site("https://www.linkedin.com/company/fund/"), social);
  assert.equal(site("https://www.crunchbase.com/organization/fund"), social);
  assert.equal(site("not a website"), social);
  assert.equal(site(""), "no website");
  assert.equal(site("   "), "no website");
});
