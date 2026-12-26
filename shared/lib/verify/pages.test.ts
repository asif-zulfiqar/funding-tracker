import assert from "node:assert/strict";
import { test } from "node:test";
import { extractLinks, htmlToText } from "./html.ts";
import { findPages, linkedinCompanyUrl, termsForbidAutomation } from "./pages.ts";

const HOME = "https://www.fund.example/";
const html = `<html><head><title>Fund &amp; Co</title><script>var hidden = "We invest";</script></head>
<body><nav><a href="/">Home</a><a href="/about-us">About</a><a href="https://fund.example/portfolio/">Our portfolio</a>
<a href="/get-in-touch#form">Get in touch</a><a href="/privacy-policy">Privacy</a><a href="/terms-of-use">Terms of Use</a>
<a href="mailto:partner@fund.example">Email us</a><a href="tel:+92300000000">Call</a>
<a href="https://www.linkedin.com/in/some-partner">Partner</a><a href="https://pk.linkedin.com/company/fund-co/">LinkedIn</a>
<a href="https://other.example/about">Other site</a><a href="/deck.pdf">Deck</a></nav>
<p>We&nbsp;invest in <b>seed</b> startups.</p><!-- We invest in series C --></body></html>`;

test("htmlToText keeps visible text and the title, drops scripts and comments, decodes entities", () => {
  const text = htmlToText(html);
  assert.match(text, /^Fund & Co$/m);
  assert.match(text, /We invest in seed startups\./);
  assert.doesNotMatch(text, /hidden|series C/);
});

test("extractLinks never returns mailto: or tel: links", () => {
  const links = extractLinks(html, HOME);
  assert.ok(links.every((l) => l.url.startsWith("http")));
  assert.ok(!links.some((l) => /mailto|tel:/.test(l.url)));
  assert.ok(links.some((l) => l.url === "https://www.fund.example/get-in-touch")); // #hash dropped
});

test("findPages picks same-site about, portfolio, contact and terms links only", () => {
  assert.deepEqual(findPages(extractLinks(html, HOME), HOME), {
    about: "https://www.fund.example/about-us",
    portfolio: "https://fund.example/portfolio/",
    contact: "https://www.fund.example/get-in-touch",
    terms: "https://www.fund.example/terms-of-use",
  });
  assert.deepEqual(findPages(extractLinks('<a href="https://other.example/about">About</a>', HOME), HOME), {});
});

test("LinkedIn: only a company page linked on the firm's site, never a personal profile", () => {
  assert.equal(linkedinCompanyUrl(extractLinks(html, HOME)), "https://www.linkedin.com/company/fund-co");
  assert.equal(linkedinCompanyUrl(extractLinks('<a href="https://linkedin.com/in/jane">x</a>', HOME)), null);
});

test("terms: a ban on scraping or automated access is found; ordinary terms are not", () => {
  assert.match(
    termsForbidAutomation("Welcome. You may not use any robot, spider, scraper or other automated means to access the Site. Thanks.") ?? "",
    /^You may not use any robot/,
  );
  assert.notEqual(termsForbidAutomation("Data mining of this website is strictly prohibited."), null);
  assert.notEqual(termsForbidAutomation("No crawling of the site without our prior written consent."), null);
  assert.equal(termsForbidAutomation("You may not copy our logo. Our site uses cookies. Crawlers should follow robots.txt."), null);
});
