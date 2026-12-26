import assert from "node:assert/strict";
import { test } from "node:test";
import { isAllowed, parseRobots, policyFor, robotsOutcome } from "./robots.ts";

const TOKEN = "funding-tracker-verify";

test("robots.txt: * group, longest match wins, Allow wins a tie, empty Disallow allows all", () => {
  const policy = policyFor(
    parseRobots(`
# comment
User-agent: *
Disallow: /private
Allow: /private/press
Disallow: /*.pdf$
Disallow:
Crawl-delay: 5
`),
    TOKEN,
  );
  assert.equal(isAllowed(policy, "/"), true);
  assert.equal(isAllowed(policy, "/about"), true);
  assert.equal(isAllowed(policy, "/private/team"), false);
  assert.equal(isAllowed(policy, "/private/press/2026"), true);
  assert.equal(isAllowed(policy, "/files/deck.pdf"), false);
  assert.equal(isAllowed(policy, "/files/deck.pdf?x=1"), true); // $ anchors the end
  assert.equal(policy.crawlDelaySeconds, 5);
  assert.equal(isAllowed(policyFor(parseRobots("User-agent: *\nAllow: /p\nDisallow: /p"), TOKEN), "/page"), true);
});

test("robots.txt: a group naming our user agent replaces the * group", () => {
  const text = "User-agent: *\nDisallow: /\n\nUser-agent: Funding-Tracker-Verify\nUser-agent: other\nDisallow: /portfolio\n";
  const policy = policyFor(parseRobots(text), TOKEN);
  assert.equal(isAllowed(policy, "/"), true);
  assert.equal(isAllowed(policy, "/portfolio"), false);
  // Another bot's name does not apply to us.
  const other = policyFor(parseRobots("User-agent: Googlebot\nDisallow: /\n"), TOKEN);
  assert.equal(isAllowed(other, "/anything"), true);
});

test("robots.txt: Disallow: / blocks everything except robots.txt itself", () => {
  const policy = policyFor(parseRobots("User-agent: *\nDisallow: /"), TOKEN);
  assert.equal(isAllowed(policy, "/"), false);
  assert.equal(isAllowed(policy, "/contact"), false);
  assert.equal(isAllowed(policy, "/robots.txt"), true);
});

test("robots.txt answers: 404 allows all, 401/403 and 5xx and no answer stop", () => {
  assert.equal(robotsOutcome(404, "", TOKEN).ok, true);
  assert.equal(robotsOutcome(410, "", TOKEN).ok, true);
  const refused = robotsOutcome(403, "", TOKEN);
  assert.equal(refused.ok, false);
  assert.match(!refused.ok ? refused.reason : "", /refused \(HTTP 403\)/);
  const down = robotsOutcome(503, "", TOKEN);
  assert.match(!down.ok ? down.reason : "", /could not be read \(HTTP 503\)/);
  assert.equal(robotsOutcome(null, "", TOKEN).ok, false);
  const ok = robotsOutcome(200, "User-agent: *\nDisallow: /x", TOKEN);
  assert.equal(ok.ok && isAllowed(ok.policy, "/x"), false);
});
