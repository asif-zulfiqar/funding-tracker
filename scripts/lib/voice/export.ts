// Rows of data/voice-vc-firms.csv (npm run export:voice). Pure, so it can be tested.

import { COUNTRIES } from "../../../shared/constants.ts";
import type { VoiceFirmRow } from "./store.ts";

export const VOICE_EXPORT_FILE = "data/voice-vc-firms.csv";

export const VOICE_EXPORT_HEADER = [
  "name", "country", "website", "number of voice startups", "voice startups", "proof type", "proof links", "check status",
];

const COUNTRY_ORDER = new Map<string, number>(COUNTRIES.map((c, i) => [c.code, i]));

const entries = (evidence: unknown): Record<string, unknown>[] =>
  Array.isArray(evidence) ? evidence.filter((e): e is Record<string, unknown> => typeof e === "object" && e !== null) : [];

/** "deal", "firm website", "both", or "" when there is no proof entry. */
export function proofType(evidence: unknown): string {
  const kinds = new Set(entries(evidence).map((e) => e.kind));
  if (kinds.has("deal") && kinds.has("website")) return "both";
  if (kinds.has("deal")) return "deal";
  if (kinds.has("website")) return "firm website";
  return "";
}

/** Deal sources and website pages behind the match, each once, in the saved order. */
export function proofLinks(evidence: unknown): string[] {
  const links: string[] = [];
  for (const e of entries(evidence)) {
    const url = e.kind === "deal" ? e.source_url : e.kind === "website" ? e.page_url : null;
    if (typeof url === "string" && !links.includes(url)) links.push(url);
  }
  return links;
}

/** Countries in run order (PK, AE, QA, SA, US, GB, CA, AU), then others; then most voice startups, then name. */
export function buildVoiceExportRows(firms: readonly VoiceFirmRow[]): string[][] {
  const count = (f: VoiceFirmRow) => f.voice_startups?.length ?? 0;
  const sorted = [...firms].sort(
    (a, b) =>
      (COUNTRY_ORDER.get(a.country ?? "") ?? 99) - (COUNTRY_ORDER.get(b.country ?? "") ?? 99) ||
      count(b) - count(a) ||
      a.name.localeCompare(b.name),
  );
  return [
    VOICE_EXPORT_HEADER,
    ...sorted.map((f) => [
      f.name,
      f.country ?? "",
      f.website ?? "",
      String(count(f)),
      (f.voice_startups ?? []).join("; "),
      proofType(f.voice_evidence),
      proofLinks(f.voice_evidence).join("; "),
      f.check_status,
    ]),
  ];
}
