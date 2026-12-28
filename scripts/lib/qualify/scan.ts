// npm run scan:fit for one investor, and its database reads and writes (secret-key client).
// Never writes stages, ai_focus, b2b, geo_scope or fit_evidence: those belong to qualify.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { FitStatus } from "../../../shared/constants.ts";
import { readClaims, rowValue } from "../../../shared/lib/directory/claims.ts";
import { decideFit, type FitAnswers, type FitChecks, type FitDecision } from "../../../shared/lib/qualify/decide.ts";
import { readInvestorSite, type SiteRecord } from "../../../shared/lib/qualify/read-site.ts";
import { scanPages } from "../../../shared/lib/qualify/scan-text.ts";
import { SCAN_MIGRATION } from "../../../shared/lib/qualify/store.ts";
import type { Fetcher } from "../../../shared/lib/verify/fetcher.ts";

export interface ScanCandidate {
  id: string;
  name: string;
  type: string | null;
  country: string | null;
  website: string;
  founder_notes: string | null;
  early_deal_count: number | null;
  directory_data: unknown;
  created_at: string;
}

/** Saved in investors.fit_scan; quotes and checks have the same shape as in fit_evidence. */
export interface FitScan extends SiteRecord {
  quotes: Record<string, { value: unknown; quote: string; page_url: string; only?: boolean }>;
  /** Only when this scan gave a status. */
  checks: FitChecks | null;
}

export interface ScanResult {
  scannedAt: string;
  scan: FitScan;
  answers: FitAnswers | null;
  /** Null: fit_status stays unchecked. */
  decision: FitDecision | null;
}

/**
 * The status after a scan: likely, or not_fit when a sentence or a list rules the investor out.
 * Null when early stage or AI is not shown, or the scan itself found nothing. Never fit.
 */
export function decideScan(answers: FitAnswers, c: Pick<ScanCandidate, "early_deal_count" | "directory_data">): FitDecision | null {
  if (!answers.stages && !answers.aiFocus && !answers.b2b && !answers.geoScope) return null;
  const d = decideFit({ answers: null, earlyDealCount: c.early_deal_count ?? 0, siteProblem: null, scan: answers, directory: readClaims(c.directory_data) });
  if (d.checks.early_stage.value !== "yes" || d.checks.ai.value !== "yes") return null;
  return d.status === "likely" || d.status === "not_fit" ? d : null;
}

export async function scanInvestor(investor: ScanCandidate, fetcher: Fetcher, now: () => Date = () => new Date()): Promise<ScanResult> {
  const { record, pages } = await readInvestorSite(investor, fetcher);
  const scannedAt = now().toISOString();
  if (record.site_problem) return { scannedAt, scan: { ...record, quotes: {}, checks: null }, answers: null, decision: null };
  const answers = scanPages(investor.name, pages);
  const decision = decideScan(answers, investor);
  const quotes: FitScan["quotes"] = {};
  if (answers.stages) quotes.stages = answers.stages;
  if (answers.aiFocus) quotes.ai_focus = answers.aiFocus;
  if (answers.b2b) quotes.b2b = answers.b2b;
  if (answers.geoScope) quotes.geo_scope = answers.geoScope;
  return { scannedAt, scan: { ...record, quotes, checks: decision?.checks ?? null }, answers, decision };
}

/** A family office whose notes say "Says it backs startups". */
function backsStartups(c: ScanCandidate): boolean {
  const text = [c.founder_notes, rowValue(c.directory_data, ["Notes"]), rowValue(c.directory_data, ["Office type"])].filter(Boolean).join(" ");
  return /\bfamily[- ]offices?\b/i.test(text) && /\bsays it backs startups\b/i.test(text);
}

/** Early stage or AI in an investor list first, then family offices that back startups, then VC firms, then the rest. */
export function orderScanCandidates(rows: readonly ScanCandidate[]): ScanCandidate[] {
  const rank = (c: ScanCandidate) => {
    const claims = readClaims(c.directory_data);
    if (claims.early || claims.ai) return 0;
    if (backsStartups(c)) return 1;
    return c.type === "vc" ? 2 : 3;
  };
  return rows
    .map((row) => ({ row, rank: rank(row), added: Date.parse(row.created_at) }))
    .sort((a, b) => a.rank - b.rank || a.added - b.added || a.row.id.localeCompare(b.row.id))
    .map((x) => x.row);
}

const PAGE = 1000;

/** Everyone but angels, with a website, not qualified and not scanned yet (a stopped run resumes). */
export async function loadScanCandidates(db: SupabaseClient): Promise<ScanCandidate[]> {
  const rows: ScanCandidate[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("investors")
      .select("id, name, type, country, website, founder_notes, early_deal_count, directory_data, created_at")
      .or("type.is.null,type.neq.angel")
      .not("website", "is", null)
      .eq("fit_status", "unchecked")
      .is("fit_scanned_at", null)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`load investors to scan: ${error.message}. Run every migration up to ${SCAN_MIGRATION}.`);
    rows.push(...((data ?? []) as ScanCandidate[]));
    if ((data ?? []).length < PAGE) return orderScanCandidates(rows);
  }
}

/** Saves one scan. The status is only set while it is still unchecked, so a qualify result is never replaced. */
export async function saveFitScan(db: SupabaseClient, id: string, r: ScanResult): Promise<FitStatus | null> {
  const scan = { fit_scanned_at: r.scannedAt, fit_scan: r.scan };
  if (r.decision) {
    const { data, error } = await db
      .from("investors")
      .update({ ...scan, fit_status: r.decision.status, fit_reason: r.decision.reason })
      .eq("id", id)
      .eq("fit_status", "unchecked")
      .select("id");
    if (error) throw new Error(`save scan: ${error.message}`);
    if ((data ?? []).length > 0) return r.decision.status;
  }
  const { error } = await db.from("investors").update(scan).eq("id", id);
  if (error) throw new Error(`save scan: ${error.message}`);
  return null;
}
