// Database reads and writes for npm run verify and npm run export:vc (secret-key client).
// Known values are never overwritten: only nulls are filled; invests_in only grows.

import type { SupabaseClient } from "@supabase/supabase-js";
import { fillNulls } from "../../../shared/lib/collect/dedupe.ts";
import { unionCodes } from "../collect/store.ts";
import type { VcFirmRow } from "../../../shared/lib/verify/vc-firms.ts";
import type { FirmFields, VerifyResult } from "../../../shared/lib/verify/verify-firm.ts";

const PAGE = 1000;

export interface UncheckedFirm {
  id: string;
  name: string;
  country: string | null;
  website: string | null;
  invests_in: string[] | null;
}

async function selectAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, what: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw new Error(`${what}: ${error.message}`);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

/** VC firms not checked yet, oldest first, so a stopped run resumes where it stopped. */
export function loadUncheckedFirms(db: SupabaseClient): Promise<UncheckedFirm[]> {
  return selectAll<UncheckedFirm>(
    (from, to) =>
      db
        .from("investors")
        .select("id, name, country, website, invests_in")
        .eq("type", "vc")
        .eq("check_status", "unchecked")
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    "load unchecked VC firms",
  );
}

export function loadVcFirms(db: SupabaseClient): Promise<VcFirmRow[]> {
  return selectAll<VcFirmRow>(
    (from, to) =>
      db
        .from("investors")
        .select("name, country, invests_in, stages, focus, website, linkedin_url, contact_url, last_investment, check_status, check_reason, check_evidence, checked_at")
        .eq("type", "vc")
        .order("name", { ascending: true })
        .range(from, to),
    "load VC firms",
  );
}

type Saved = Omit<FirmFields, "invests_in"> & { invests_in: string[] | null };

/** The update for one checked firm: check columns, plus details that fill nulls only. */
export function buildCheckPatch(existing: Saved, result: Extract<VerifyResult, { outcome: "checked" }>): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    check_status: result.status,
    check_reason: result.reason,
    check_evidence: result.evidence,
    checked_at: result.checkedAt,
  };
  if (result.fields) {
    const { invests_in, ...rest } = result.fields;
    Object.assign(patch, fillNulls(existing, rest));
    const union = unionCodes(existing.invests_in, invests_in);
    if ((union?.length ?? 0) > (existing.invests_in?.length ?? 0)) patch.invests_in = union;
  }
  return patch;
}

export async function saveCheck(db: SupabaseClient, firmId: string, result: Extract<VerifyResult, { outcome: "checked" }>): Promise<void> {
  const { data, error } = await db
    .from("investors")
    .select("country, invests_in, stages, focus, last_investment, website, linkedin_url, contact_url, portfolio_url")
    .eq("id", firmId)
    .single();
  if (error) throw new Error(`read investor: ${error.message}`);
  const update = await db.from("investors").update(buildCheckPatch(data as Saved, result)).eq("id", firmId);
  if (update.error) throw new Error(`save check: ${update.error.message}`);
}
