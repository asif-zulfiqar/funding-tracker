// export:fit rows with made-up investors.

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFitExportRows, FIT_EXPORT_HEADER, fitProofLinks } from "./export.ts";
import type { FitRow } from "../../../shared/lib/qualify/store.ts";

const row = (name: string, status: FitRow["fit_status"], deals: number, over: Partial<FitRow> = {}): FitRow => ({
  name, type: "vc", country: "US", website: `https://${name.toLowerCase()}.example/`, apply_url: null, stages: ["seed"],
  ai_focus: "yes", b2b: "yes", geo_scope: "global", geo_note: null, early_deal_count: deals, early_startups: ["Speakwell"],
  last_early_deal: "2026-09", fit_status: status, fit_reason: status, fit_evidence: null, fit_scan: null, ...over,
});

test("fit first, then likely, then review, most early deals first; never not_fit or unchecked", () => {
  const rows = buildFitExportRows([
    row("Review", "review", 9), row("Small", "fit", 1), row("Big", "fit", 5), row("Out", "not_fit", 20), row("Likely", "likely", 2), row("New", "unchecked", 30),
  ]);
  assert.deepEqual(rows[0], FIT_EXPORT_HEADER);
  assert.deepEqual(rows.slice(1).map((r) => r[0]), ["Big", "Small", "Likely", "Review"]);
});

test("columns, and proof links from the verified quotes", () => {
  const evidence = { quotes: { ai_focus: { page_url: "https://big.example/thesis" }, b2b: { page_url: "https://big.example/thesis" }, stages: { page_url: "https://big.example/" } }, checks: { early_stage: { value: "yes", source: "website" }, ai: { value: "yes", source: "deal" }, b2b: { value: "not_stated", source: null }, geography: { value: "global", source: "website" } } };
  assert.deepEqual(fitProofLinks(evidence), ["https://big.example/thesis", "https://big.example/"]);
  const [, line] = buildFitExportRows([row("Big", "fit", 5, { apply_url: "https://big.example/apply", geo_note: "worldwide", fit_evidence: evidence })]);
  assert.deepEqual(line, [
    "Big", "vc", "US", "https://big.example/", "https://big.example/apply", "seed", "yes", "not_stated", "global", "worldwide",
    "5", "Speakwell", "2026-09", "fit", "fit", "early stage: website; AI: deal; geography: website", "https://big.example/thesis; https://big.example/",
  ]);
});
