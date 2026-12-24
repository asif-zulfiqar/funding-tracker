// What investors.voice_evidence holds, and merging new entries in without repeats.
// Entries already saved are never removed or changed.

import type { VoiceAi } from "../../../shared/constants.ts";

export interface DealEvidence {
  kind: "deal";
  startup: string;
  stage: string | null;
  /** As the deal file gives it: YYYY-MM or YYYY-MM-DD, or null. */
  date: string | null;
  source_url: string;
}

export interface WebsiteEvidence {
  kind: "website";
  /** Set for a startup match. */
  startup?: string;
  /** Set for a phrase match. */
  phrase?: string;
  page_url: string;
  /** At most 200 characters of the page around the match. */
  snippet: string;
}

/** One per website scan, whatever the result: what was read, or why it could not be. */
export interface ScanNote {
  kind: "scan";
  result: "yes" | "not_found" | "unread";
  reason: string | null;
  pages: string[];
  checked_at: string;
}

export type VoiceEvidence = DealEvidence | WebsiteEvidence | ScanNote;

const lower = (s: string) => s.trim().toLowerCase();

/** Two entries with the same key are the same piece of evidence. */
export function evidenceKey(entry: unknown): string {
  if (typeof entry !== "object" || entry === null) return JSON.stringify(entry);
  const e = entry as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  if (e.kind === "deal") return ["deal", lower(str(e.startup)), lower(str(e.stage)), str(e.date), str(e.source_url)].join("|");
  if (e.kind === "website") {
    const what = e.startup ? `s:${lower(str(e.startup))}` : `p:${lower(str(e.phrase))}`;
    return ["website", what, str(e.page_url)].join("|");
  }
  if (e.kind === "scan") return ["scan", str(e.checked_at)].join("|");
  return JSON.stringify(entry);
}

/** The saved list with the new entries added (repeats left out), and how many were added. */
export function mergeEvidence(saved: unknown, added: readonly VoiceEvidence[]): { list: unknown[]; added: number } {
  const list: unknown[] = Array.isArray(saved) ? [...saved] : [];
  const keys = new Set(list.map(evidenceKey));
  let count = 0;
  for (const entry of added) {
    const key = evidenceKey(entry);
    if (keys.has(key)) continue;
    keys.add(key);
    list.push(entry);
    count++;
  }
  return { list, added: count };
}

/** Startup names merged, ignoring case; saved spellings are kept. */
export function mergeStartups(saved: readonly string[] | null, added: readonly string[]): { list: string[]; added: number } {
  const list = [...(saved ?? [])];
  const keys = new Set(list.map(lower));
  let count = 0;
  for (const name of added) {
    const clean = name.trim();
    if (!clean || keys.has(lower(clean))) continue;
    keys.add(lower(clean));
    list.push(clean);
    count++;
  }
  return { list, added: count };
}

/** A firm stays "yes" once it is "yes": a later scan never downgrades it. */
export function nextVoiceAi(saved: VoiceAi, found: "yes" | "not_found" | null): VoiceAi {
  if (saved === "yes" || found === "yes") return "yes";
  return found ?? saved;
}
