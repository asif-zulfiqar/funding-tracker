// Matching the investors of a list with the saved ones, and what to insert or update.
// Firms: website host first, then normalized name. People: LinkedIn profile first, then
// name, unless something shows two different people. Saved investors get empty fields
// filled only; the source, its rows and contact names are added. check_status, fit_status
// and geo_scope are never touched. Pure, so it can be tested.

import { isPlainObject } from "../../../shared/lib/collect/json.ts";
import { hostOf } from "../../../shared/lib/verify/website.ts";
import type { DirectoryEntry } from "../../../shared/lib/directory/claims.ts";
import { canonical, linkedinPersonKey } from "./clean.ts";
import { bump, differentPeople, mergeEntry, SKIPS, union, type DirInvestor } from "./plan.ts";

const FILLABLE = [
  "type", "country", "website", "linkedin_url", "source_url", "stages", "verticals", "check_size", "leads_rounds", "cold_investments",
  "founder_notes", "geo_note",
] as const;

export interface SavedInvestor {
  id: string;
  name: string;
  normalized_name: string;
  type: string | null;
  country: string | null;
  website: string | null;
  linkedin_url: string | null;
  source_url: string | null;
  stages: string[] | null;
  verticals: string[] | null;
  check_size: string | null;
  leads_rounds: string | null;
  cold_investments: string | null;
  founder_notes: string | null;
  geo_note: string | null;
  contact_names: string[] | null;
  directory_source: string[] | null;
  directory_data: unknown;
}

export const SAVED_COLUMNS =
  "id, name, normalized_name, type, country, website, linkedin_url, source_url, stages, verticals, check_size, leads_rounds, cold_investments, founder_notes, geo_note, contact_names, directory_source, directory_data";

export type InvestorInsert = Omit<SavedInvestor, "id"> & { status: "unverified"; check_status: "unchecked" };

export interface DirSplit {
  inserts: InvestorInsert[];
  /** Only the columns that change, plus the name columns an upsert by id needs. */
  updates: Record<string, unknown>[];
  unchanged: number;
  /** Investors of the list that matched a saved one already matched by another of the list. */
  sameSaved: number;
  matchedByWebsite: number;
  matchedByLinkedin: number;
  matchedByName: number;
  /** Investors of the list skipped here, by reason. */
  skips: Map<string, number>;
}

const isEmpty = (v: unknown) => v === null || v === undefined || (Array.isArray(v) && v.length === 0);
const sourcesOf = (data: unknown) => (isPlainObject(data) ? data : {});

function savedEntry(data: unknown, source: string): DirectoryEntry | null {
  const e = sourcesOf(data)[source];
  if (!isPlainObject(e) || !Array.isArray(e.rows)) return null;
  return { format: String(e.format ?? ""), rows: e.rows as Record<string, string>[], values: isPlainObject(e.values) ? e.values : {} };
}

/** Why a person must not be merged into the saved investor of the same name, or null. */
function personConflict(saved: SavedInvestor, inv: DirInvestor, source: string): string | null {
  const earlier = savedEntry(saved.directory_data, source);
  if (earlier) {
    // The same row imported before: the same person.
    const rows = new Set(earlier.rows.map(canonical));
    if (inv.entry.rows.some((r) => rows.has(canonical(r)))) return null;
  }
  if (saved.type === "vc") return SKIPS.firmName;
  if (differentPeople(saved, inv)) return SKIPS.samePersonName;
  // A single word ("Sam") does not say who it is.
  return inv.normalizedName.includes(" ") ? null : SKIPS.unsurePerson;
}

export function splitDirectory(investors: readonly DirInvestor[], savedRows: readonly SavedInvestor[], source: string): DirSplit {
  const saved = savedRows.map((s) => ({ ...s })); // changed below, so later matches see the fills
  const byHost = new Map<string, SavedInvestor>();
  const byName = new Map<string, SavedInvestor>();
  const byLinkedin = new Map<string, SavedInvestor>();
  for (const s of saved) {
    const host = s.website ? hostOf(s.website) : null;
    if (host && !byHost.has(host)) byHost.set(host, s);
    byName.set(s.normalized_name, s);
    const link = linkedinPersonKey(s.linkedin_url);
    if (link && !byLinkedin.has(link)) byLinkedin.set(link, s);
  }

  const split: DirSplit = {
    inserts: [], updates: [], unchanged: 0, sameSaved: 0, matchedByWebsite: 0, matchedByLinkedin: 0, matchedByName: 0, skips: new Map(),
  };
  const newNames = new Map<string, DirInvestor>();
  const changes = new Map<string, { saved: SavedInvestor; patch: Record<string, unknown> }>();

  // Firms first: when a person and a firm of one list share a name, the firm is saved.
  for (const inv of [...investors.filter((i) => !i.person), ...investors.filter((i) => i.person)]) {
    let match: SavedInvestor | undefined;
    const link = inv.person ? linkedinPersonKey(inv.linkedin_url) : null;
    if (link) match = byLinkedin.get(link);
    if (match) split.matchedByLinkedin++;
    else if (!inv.person && inv.host && (match = byHost.get(inv.host))) split.matchedByWebsite++;
    else if ((match = byName.get(inv.normalizedName))) {
      const conflict = inv.person ? personConflict(match, inv, source) : null;
      if (conflict) {
        bump(split.skips, conflict);
        continue;
      }
      split.matchedByName++;
    }

    if (!match) {
      if (newNames.has(inv.normalizedName)) {
        bump(split.skips, newNames.get(inv.normalizedName)?.person ? SKIPS.samePersonName : SKIPS.firmName);
        continue;
      }
      newNames.set(inv.normalizedName, inv);
      split.inserts.push(insertRow(inv, source));
      continue;
    }

    const change = changes.get(match.id) ?? { saved: match, patch: {} };
    if (changes.has(match.id)) split.sameSaved++;
    changes.set(match.id, change);
    const current = match as unknown as Record<string, unknown>;
    const set = (key: string, value: unknown) => {
      current[key] = value;
      change.patch[key] = value;
    };
    for (const key of FILLABLE) if (isEmpty(current[key]) && !isEmpty(inv[key])) set(key, inv[key]);
    const contacts = union(match.contact_names, inv.contact_names);
    if (contacts.length > (match.contact_names?.length ?? 0)) set("contact_names", contacts);
    const sources = union(match.directory_source, [source]);
    if (sources.length > (match.directory_source?.length ?? 0)) set("directory_source", sources);
    const earlier = savedEntry(match.directory_data, source);
    const entry = earlier ? mergeEntry(earlier, inv.entry) : inv.entry;
    if (!earlier || canonical(entry) !== canonical(earlier)) set("directory_data", { ...sourcesOf(match.directory_data), [source]: entry });
  }

  for (const { saved: s, patch } of changes.values()) {
    if (Object.keys(patch).length === 0) split.unchanged++;
    else split.updates.push({ id: s.id, name: s.name, normalized_name: s.normalized_name, ...patch });
  }
  return split;
}

function insertRow(inv: DirInvestor, source: string): InvestorInsert {
  return {
    name: inv.name, normalized_name: inv.normalizedName, type: inv.type, country: inv.country, website: inv.website,
    linkedin_url: inv.linkedin_url, source_url: inv.source_url, stages: inv.stages, verticals: inv.verticals, check_size: inv.check_size,
    leads_rounds: inv.leads_rounds, cold_investments: inv.cold_investments, founder_notes: inv.founder_notes, geo_note: inv.geo_note,
    contact_names: inv.contact_names, directory_source: [source], directory_data: { [source]: inv.entry },
    status: "unverified", check_status: "unchecked",
  };
}

/**
 * Updates in batches where every row has the same columns: an upsert sets every column it is
 * sent, so a mixed batch would write null over known values.
 */
export function updateBatches(updates: readonly Record<string, unknown>[], size: number): Record<string, unknown>[][] {
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const u of updates) {
    const key = Object.keys(u).sort().join(",");
    groups.set(key, [...(groups.get(key) ?? []), u]);
  }
  return [...groups.values()].flatMap((g) => Array.from({ length: Math.ceil(g.length / size) }, (_, i) => g.slice(i * size, (i + 1) * size)));
}
