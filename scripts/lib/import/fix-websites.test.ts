// Wrong saved websites: the new rejected hosts and fix:websites planning. Made-up rows only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { websiteRejection } from "../../../shared/lib/verify/website.ts";
import { countByHost, planWebsiteFixes } from "./fix-websites.ts";

test("websiteRejection refuses podcasts, Spotify, Snapchat, Carta, Ceros and the unrelated companies", () => {
  for (const url of [
    "https://podcasts.apple.com/us/podcast/x/id1", "https://open.spotify.com/show/x", "https://www.snapchat.com/add/x",
    "https://carta.com/", "https://app.carta.com/fund", "https://view.ceros.com/x", "https://arkpes.com/",
    "https://www.netagesolutions.com/", "https://fiscloudservices.com/",
  ]) {
    assert.ok(websiteRejection(url), `${url} should be rejected`);
  }
  // Only those hosts: apple.com itself and look-alikes stay allowed.
  assert.equal(websiteRejection("https://www.apple.com/"), null);
  assert.equal(websiteRejection("https://notcarta.com/"), null);
});

test("planWebsiteFixes lists only rejected websites, counted per host", () => {
  const fixes = planWebsiteFixes([
    { id: "1", name: "Fund One", website: "https://fundone.example/" },
    { id: "2", name: "Fund Two", website: "https://podcasts.apple.com/us/podcast/fund-two/id9" },
    { id: "3", name: "Fund Three", website: "https://www.linkedin.com/company/fund-three" },
    { id: "4", name: "Fund Four", website: "https://podcasts.apple.com/us/podcast/fund-four/id8" },
    { id: "5", name: "Y Combinator", website: "https://www.ycombinator.com/" },
    { id: "6", name: "Fund Six", website: "https://www.ycombinator.com/companies/six" },
  ]);
  assert.deepEqual(fixes.map((f) => f.id), ["2", "3", "4", "6"]);
  assert.deepEqual(countByHost(fixes), [["podcasts.apple.com", 2], ["linkedin.com", 1], ["ycombinator.com", 1]]);
});
