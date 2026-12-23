// Duplicate rules shared by the database writer and --test mode.
// - Same startup (normalized name) and same stage within 60 days = one round; its sources are combined.
// - Investors: same normalized name = one investor.
// - Resources: same type, normalized name and country (null = global) = one resource.
// Merging only fills values that were null. It never overwrites a known value.

import type { Stage } from "../../../shared/constants.ts";
import type { InvestorCandidate, ResourceCandidate, StartupCandidate } from "./validate.ts";

export const ROUND_MERGE_DAYS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

export function daysBetween(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS;
}

/** Index of the round this one should merge into, or -1. Rounds with no date never match. */
export function findMergeableRound(
  rounds: readonly { stage: Stage | string | null; announcedAt: string | null }[],
  candidate: { stage: Stage; announcedAt: string },
  windowDays = ROUND_MERGE_DAYS,
): number {
  return rounds.findIndex(
    (r) =>
      r.stage === candidate.stage &&
      r.announcedAt !== null &&
      daysBetween(r.announcedAt, candidate.announcedAt) <= windowDays,
  );
}

/** Returns the fields of `incoming` that are null or empty in `existing` and known in `incoming`. */
export function fillNulls<T extends object>(existing: T, incoming: Partial<T>): Partial<T> {
  const patch: Partial<T> = {};
  for (const key of Object.keys(incoming) as (keyof T)[]) {
    const current = existing[key];
    const next = incoming[key];
    const currentEmpty = current === null || current === undefined || (Array.isArray(current) && current.length === 0);
    const nextKnown = next !== null && next !== undefined && !(Array.isArray(next) && next.length === 0);
    if (currentEmpty && nextKnown) patch[key] = next;
  }
  return patch;
}

export interface MergedRound {
  startup: Omit<StartupCandidate, "stage" | "amount" | "currency" | "announcedAt" | "investors" | "sourceUrl">;
  stage: Stage;
  announcedAt: string;
  amount: number | null;
  currency: string | null;
  investors: StartupCandidate["investors"];
  sourceUrls: string[];
}

/** Combines startup candidates into rounds using the 60-day rule. */
export function mergeStartupCandidates(candidates: readonly StartupCandidate[]): MergedRound[] {
  const rounds: MergedRound[] = [];
  for (const c of candidates) {
    const sameStartup = rounds.filter((r) => r.startup.normalizedName === c.normalizedName);
    const index = findMergeableRound(sameStartup, c);
    if (index === -1) {
      const { stage, amount, currency, announcedAt, investors, sourceUrl, ...startup } = c;
      // A known startup's details are filled from the new candidate, never overwritten.
      const known = rounds.find((r) => r.startup.normalizedName === c.normalizedName)?.startup;
      rounds.push({
        startup: known ? { ...known, ...fillNulls(known, startup) } : startup,
        stage, announcedAt, amount, currency, investors: [...investors], sourceUrls: [sourceUrl],
      });
      continue;
    }
    const round = sameStartup[index];
    if (!round.sourceUrls.includes(c.sourceUrl)) round.sourceUrls.push(c.sourceUrl);
    if (round.amount === null && c.amount !== null) {
      round.amount = c.amount;
      round.currency = c.currency;
    }
    for (const inv of c.investors) {
      if (!round.investors.some((i) => i.normalizedName === inv.normalizedName)) round.investors.push(inv);
    }
  }
  return rounds;
}

export function resourceKey(r: Pick<ResourceCandidate, "type" | "normalizedName" | "country">): string {
  return `${r.type}|${r.normalizedName}|${r.country ?? "global"}`;
}

/** Keeps one item per key; later duplicates only fill null fields of the first. */
export function dedupeBy<T extends object>(items: readonly T[], key: (item: T) => string): T[] {
  const byKey = new Map<string, T>();
  for (const item of items) {
    const k = key(item);
    const existing = byKey.get(k);
    byKey.set(k, existing ? { ...existing, ...fillNulls(existing, item) } : { ...item });
  }
  return [...byKey.values()];
}

export const dedupeInvestors = (items: readonly InvestorCandidate[]) =>
  dedupeBy(items, (i) => i.normalizedName);

export const dedupeResources = (items: readonly ResourceCandidate[]) => dedupeBy(items, resourceKey);
