// Rows of data/fit-investors.csv (npm run export:fit). Pure, so it can be tested.

import type { FitRow } from "./store.ts";

export const FIT_EXPORT_FILE = "data/fit-investors.csv";

export const FIT_EXPORT_HEADER = [
  "name", "type", "country", "website", "apply link", "stages", "AI", "B2B", "geography", "geography note",
  "early deals", "startups", "last deal", "status", "reason", "proof links",
];

const STATUS_ORDER: Record<string, number> = { fit: 0, review: 1 };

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

/** fit first, then review (never not_fit or unchecked); then most early deals, then name. */
export function buildFitExportRows(rows: readonly FitRow[]): string[][] {
  const kept = rows.filter((r) => r.fit_status === "fit" || r.fit_status === "review");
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
      list(r.stages),
      r.ai_focus ?? "",
      r.b2b ?? "",
      r.geo_scope ?? "",
      r.geo_note ?? "",
      r.early_deal_count === null ? "" : String(r.early_deal_count),
      list(r.early_startups),
      r.last_early_deal ?? "",
      r.fit_status,
      r.fit_reason ?? "",
      fitProofLinks(r.fit_evidence).join("; "),
    ]),
  ];
}
