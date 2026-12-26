// Database reads and writes for npm run import:voice, scan:voice and export:voice
// (secret-key client). check_status is never changed here.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { CheckStatus, VoiceAi } from "../../../shared/constants.ts";
import type { SavedInvestor } from "../../../shared/lib/voice/deals.ts";
import { mergeEvidence, mergeStartups, nextVoiceAi } from "../../../shared/lib/voice/evidence.ts";
import type { FirmScan } from "./scan-site.ts";

const PAGE = 1000;
export const VOICE_MIGRATION = "20261224000300_investor_voice_ai.sql";

async function selectAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, what: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw new Error(`${what}: ${error.message}. Run migration ${VOICE_MIGRATION}.`);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

export function loadInvestorsForDeals(db: SupabaseClient): Promise<SavedInvestor[]> {
  return selectAll<SavedInvestor>(
    (from, to) =>
      db
        .from("investors")
        .select("id, normalized_name, type, country, website, source_url, voice_ai, voice_startups, voice_evidence")
        .order("id")
        .range(from, to),
    "read investors",
  );
}

export interface FirmToScan {
  id: string;
  name: string;
  country: string | null;
  website: string;
  invests_in: string[] | null;
}

/** VC firms with a website whose site has not been scanned yet, oldest first (a stopped run resumes). */
export function loadFirmsToScan(db: SupabaseClient): Promise<FirmToScan[]> {
  return selectAll<FirmToScan>(
    (from, to) =>
      db
        .from("investors")
        .select("id, name, country, website, invests_in")
        .eq("type", "vc")
        .not("website", "is", null)
        .is("voice_checked_at", null)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    "load VC firms to scan",
  );
}

export interface SavedVoice {
  voice_ai: VoiceAi;
  voice_startups: string[] | null;
  voice_evidence: unknown;
}

/**
 * The update after a scan: matches are added, "yes" is never downgraded, an unreadable site
 * keeps voice_ai as it was. The scan note (result and reason) is always added.
 */
export function buildScanPatch(saved: SavedVoice, scan: FirmScan): Record<string, unknown> {
  const patch: Record<string, unknown> = { voice_checked_at: scan.note.checked_at };
  const voiceAi = nextVoiceAi(saved.voice_ai, scan.found);
  if (voiceAi !== saved.voice_ai) patch.voice_ai = voiceAi;
  const startups = mergeStartups(saved.voice_startups, scan.matches.flatMap((m) => (m.startup ? [m.startup] : [])));
  if (startups.added > 0) patch.voice_startups = startups.list;
  patch.voice_evidence = mergeEvidence(saved.voice_evidence, [...scan.matches, scan.note]).list;
  return patch;
}

/** Re-reads the firm (import:voice may have run meanwhile), then saves the scan. */
export async function saveScan(db: SupabaseClient, firmId: string, scan: FirmScan): Promise<void> {
  const { data, error } = await db.from("investors").select("voice_ai, voice_startups, voice_evidence").eq("id", firmId).single();
  if (error) throw new Error(`read investor: ${error.message}`);
  const update = await db.from("investors").update(buildScanPatch(data as SavedVoice, scan)).eq("id", firmId);
  if (update.error) throw new Error(`save scan: ${update.error.message}`);
}

export interface VoiceFirmRow {
  name: string;
  country: string | null;
  website: string | null;
  voice_startups: string[] | null;
  voice_evidence: unknown;
  check_status: CheckStatus;
}

export function loadVoiceFirms(db: SupabaseClient): Promise<VoiceFirmRow[]> {
  return selectAll<VoiceFirmRow>(
    (from, to) =>
      db
        .from("investors")
        .select("name, country, website, voice_startups, voice_evidence, check_status")
        .eq("type", "vc")
        .eq("voice_ai", "yes")
        .order("name", { ascending: true })
        .range(from, to),
    "load Voice AI firms",
  );
}
