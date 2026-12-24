// export:voice rows. Made-up firms only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildVoiceExportRows, proofLinks, proofType, VOICE_EXPORT_HEADER } from "./export.ts";
import type { VoiceFirmRow } from "./store.ts";

const deal = (startup: string, url: string) => ({ kind: "deal", startup, stage: "Seed", date: "2026-03", source_url: url });
const site = (url: string) => ({ kind: "website", phrase: "voice ai", page_url: url, snippet: "voice ai" });
const note = { kind: "scan", result: "yes", reason: null, pages: [], checked_at: "2026-12-24T09:00:00Z" };

const firm = (name: string, country: string | null, startups: string[], evidence: unknown[]): VoiceFirmRow => ({
  name, country, website: `https://${name.toLowerCase().replace(/\s+/g, "")}.example/`, voice_startups: startups,
  voice_evidence: evidence, check_status: "unchecked",
});

test("proof type and links come from deal and website entries only", () => {
  assert.equal(proofType([deal("A", "https://n.example/1")]), "deal");
  assert.equal(proofType([site("https://f.example/"), note]), "firm website");
  assert.equal(proofType([deal("A", "https://n.example/1"), site("https://f.example/")]), "both");
  assert.equal(proofType([note]), "");
  assert.deepEqual(proofLinks([deal("A", "https://n.example/1"), deal("B", "https://n.example/1"), site("https://f.example/"), note]), [
    "https://n.example/1", "https://f.example/",
  ]);
});

test("rows: country order PK, AE, QA, SA, US, GB, CA, AU, then others; then most voice startups", () => {
  const rows = buildVoiceExportRows([
    firm("Zed US", "US", ["A"], [deal("A", "https://n.example/1")]),
    firm("Big US", "US", ["A", "B", "C"], [deal("A", "https://n.example/1"), site("https://bigus.example/")]),
    firm("No Country", null, ["A", "B", "C", "D"], [deal("A", "https://n.example/2")]),
    firm("India Fund", "IN", ["A"], [deal("A", "https://n.example/3")]),
    firm("Karachi Fund", "PK", [], [site("https://karachifund.example/")]),
    firm("London Fund", "GB", ["A", "B"], [deal("A", "https://n.example/4")]),
  ]);
  assert.deepEqual(rows[0], VOICE_EXPORT_HEADER);
  assert.deepEqual(rows.slice(1).map((r) => r[0]), ["Karachi Fund", "Big US", "Zed US", "London Fund", "No Country", "India Fund"]);
  assert.deepEqual(rows[2], [
    "Big US", "US", "https://bigus.example/", "3", "A; B; C", "both", "https://n.example/1; https://bigus.example/", "unchecked",
  ]);
  assert.deepEqual(rows[1].slice(3, 6), ["0", "", "firm website"]);
});
