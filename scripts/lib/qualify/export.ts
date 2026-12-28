// Rows of data/fit-investors.csv (npm run export:fit). Pure, so it can be tested.

import { isPlainObject } from "../../../shared/lib/collect/json.ts";
import { readScan } from "../../../shared/lib/qualify/decide.ts";
import type { FitRow } from "../../../shared/lib/qualify/store.ts";

export const FIT_EXPORT_FILE = "data/fit-investors.csv";

export const FIT_EXPORT_HEADER = [
  "name", "type", "country", "website", "apply link", "stages", "AI", "B2B", "geography", "geography note",
  "early deals", "startups", "last deal", "status", "reason", "points from", "proof links",
];

const STATUS_ORDER: Record<string, number> = { fit: 0, likely: 1, review: 2 };

const POINT_NAMES: [string, string][] = [["early_stage", "early stage"], ["ai", "AI"], ["b2b", "B2B"], ["geography", "geography"]];

function savedPoint(evidence: unknown, key: string): { value: string; source: unknown } | null {
  const checks = isPlainObject(evidence) && isPlainObject(evidence.checks) ? evidence.checks : null;
  const p = checks?.[key];
  return isPlainObject(p) && typeof p.value === "string" ? { value: p.value, source: p.source } : null;
}

/** What the status was decided on: qualify's evidence, else what scan:fit saved. */
const decidedOn = (r: FitRow) => r.fit_evidence ?? r.fit_scan;

/** The value the decision used, so the row never disagrees with its status; null for older evidence. */
const point = (r: FitRow, key: string) => savedPoint(decidedOn(r), key)?.value ?? null;

/** Where each point came from, e.g. "early stage: deal; AI: deal; B2B: website". Not stated points are left out. */
export function pointSources(evidence: unknown): string {
  return POINT_NAMES.flatMap(([key, label]) => {
    const source = savedPoint(evidence, key)?.source;
    return typeof source === "string" ? [`${label}: ${source}`] : [];
  }).join("; ");
}

/** Pages behind the verified quotes, each once. */
export function fitProofLinks(evidence: unknown): string[] {
  const quotes = typeof evidence === "object" && evidence !== null ? (evidence as { quotes?: unknown }).quotes : null;
  if (typeof quotes !== "object" || quotes === null) return [];
  const links: string[] = [];
  for (const q of Object.values(quotes)) {
    const url = typeof q === "object" && q !== null ? (q as { page_url?: unknown }).page_url : null;
    if (typeof url === "string" && !links.includes(url)) links.push(url);
  }
  return links;
}

/** fit first, then likely, then review (never not_fit or unchecked); then most early deals, then name. */
export function buildFitExportRows(rows: readonly FitRow[]): string[][] {
  const kept = rows.filter((r) => Object.hasOwn(STATUS_ORDER, r.fit_status));
  const sorted = [...kept].sort(
    (a, b) =>
      STATUS_ORDER[a.fit_status] - STATUS_ORDER[b.fit_status] ||
      (b.early_deal_count ?? 0) - (a.early_deal_count ?? 0) ||
      a.name.localeCompare(b.name),
  );
  const list = (v: string[] | null) => (v && v.length > 0 ? v.join("; ") : "");
  return [
    FIT_EXPORT_HEADER,
    ...sorted.map((r) => [
      r.name,
      r.type ?? "",
      r.country ?? "",
      r.website ?? "",
      r.apply_url ?? "",
      list(r.stages) || list(readScan(r.fit_scan)?.stages?.value ?? null),
      point(r, "ai") ?? r.ai_focus ?? "",
      point(r, "b2b") ?? r.b2b ?? "",
      point(r, "geography") ?? r.geo_scope ?? "",
      r.geo_note ?? "",
      r.early_deal_count === null ? "" : String(r.early_deal_count),
      list(r.early_startups),
      r.last_early_deal ?? "",
      r.fit_status,
      r.fit_reason ?? "",
      pointSources(decidedOn(r)),
      fitProofLinks(decidedOn(r)).join("; "),
    ]),
  ];
}
