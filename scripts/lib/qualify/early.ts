// npm run import:early: reading data/early-stage-investors.csv and deciding what to insert or
// update. Columns are found by header name. "Fit for us" is never read: qualify decides that.
// Pure functions, so they can be tested.

import { normalizeName } from "../collect/names.ts";
import { seedWebsite } from "../verify/vc-firms.ts";
import { hostOf } from "../verify/website.ts";
import { dealDate } from "../voice/deals.ts";

export const EARLY_FILE = "data/early-stage-investors.csv";

/** The columns read, by header name (case and spacing ignored). */
export const EARLY_COLUMNS = {
  name: "Investor",
  type: "Type",
  country: "Country",
  dealCount: "Early-stage voice AI startups backed",
  lastDeal: "Latest deal",
  startups: "Startups",
  website: "Website",
  sector: "Sector (own website)",
  geography: "Geography (own website)",
  apply: "Apply link",
} as const;
type ColumnKey = keyof typeof EARLY_COLUMNS;

export const EARLY_REJECTS = { noName: "no investor name" } as const;

export const EARLY_WARNINGS = {
  website: "Website not used (saved without it)",
  country: "Country not recognised (saved as null)",
  dealCount: "deal count is not a whole number (saved as null)",
  lastDeal: "Latest deal is not YYYY-MM or YYYY-MM-DD (saved as null)",
  apply: "Apply link is not a web address (saved without it)",
  type: "Type not recognised (saved as other)",
} as const;

// Country names in the file, and the code saved for each.
const COUNTRY_NAMES: Record<string, string> = {
  pakistan: "PK",
  uae: "AE", "u.a.e.": "AE", "united arab emirates": "AE",
  qatar: "QA",
  "saudi arabia": "SA", ksa: "SA",
  usa: "US", us: "US", "u.s.": "US", "u.s.a.": "US", "united states": "US", "united states of america": "US",
  uk: "GB", gb: "GB", "u.k.": "GB", "united kingdom": "GB", "great britain": "GB", england: "GB",
  canada: "CA",
  australia: "AU",
};

/** A 2-letter code from a country name or code in the file, or null. */
export function countryCode(raw: string): string | null {
  const v = raw.trim();
  const byName = COUNTRY_NAMES[v.toLowerCase()];
  if (byName) return byName;
  return /^[A-Z]{2}$/.test(v) ? v : null;
}

/** Fund -> vc, person -> angel, everything else -> other. */
export function investorType(raw: string): { type: "vc" | "angel" | "other"; known: boolean } {
  const v = raw.toLowerCase();
  if (/\bfund\b/.test(v)) return { type: "vc", known: true };
  if (/\b(person|angel)\b/.test(v)) return { type: "angel", known: true };
  return { type: "other", known: v.trim() !== "" };
}

/** "A, B, C and 63 more" -> ["A", "B", "C"]; repeats (ignoring case) left out. */
export function splitStartups(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[,;]/)) {
    const name = part.replace(/\s+and\s+\d+\s+more\s*$/i, "").trim();
    if (!name || /^and\s+\d+\s+more$/i.test(name) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}

export interface EarlyInvestor {
  line: number;
  name: string;
  normalizedName: string;
  type: "vc" | "angel" | "other";
  country: string | null;
  website: string | null;
  host: string | null;
  early_startups: string[] | null;
  early_deal_count: number | null;
  last_early_deal: string | null;
  sector_note: string | null;
  geo_note: string | null;
  apply_url: string | null;
}

export interface EarlyPlan {
  rowsRead: number;
  investors: EarlyInvestor[];
  repeats: number;
  rejects: Map<string, number>;
  warnings: { line: number; kind: string; message: string }[];
}

const FILLABLE = ["country", "website", "early_startups", "early_deal_count", "last_early_deal", "sector_note", "geo_note", "apply_url"] as const;

const headerKey = (h: string) => h.replace(/^\uFEFF/, "").trim().replace(/\s+/g, " ").toLowerCase();

function isWebAddress(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

const note = (raw: string) => {
  const v = raw.replace(/\s+/g, " ").trim();
  return v ? v.slice(0, 500) : null;
};

/**
 * Plans the import (first row = header). The same website host, else the same normalized
 * name, is the same investor: a repeat only fills what the first row left empty.
 */
export function planEarly(rows: string[][]): EarlyPlan {
  if (rows.length === 0) throw new Error("the file is empty");
  const header = rows[0].map(headerKey);
  const col = {} as Record<ColumnKey, number>;
  const missing: string[] = [];
  for (const [key, name] of Object.entries(EARLY_COLUMNS) as [ColumnKey, string][]) {
    col[key] = header.indexOf(headerKey(name));
    if (col[key] < 0) missing.push(`"${name}"`);
  }
  if (missing.length > 0) throw new Error(`the file has no column ${missing.join(", ")}. Is it the early-stage investors file?`);

  const plan: EarlyPlan = { rowsRead: rows.length - 1, investors: [], repeats: 0, rejects: new Map(), warnings: [] };
  const byHost = new Map<string, EarlyInvestor>();
  const byName = new Map<string, EarlyInvestor>();
  const warn = (line: number, kind: string, message: string) => plan.warnings.push({ line, kind, message });

  rows.slice(1).forEach((fields, i) => {
    const line = i + 2;
    const cell = (k: ColumnKey) => (fields[col[k]] ?? "").trim();
    const name = cell("name");
    const normalizedName = normalizeName(name);
    if (!normalizedName) {
      plan.rejects.set(EARLY_REJECTS.noName, (plan.rejects.get(EARLY_REJECTS.noName) ?? 0) + 1);
      return;
    }

    const type = investorType(cell("type"));
    if (!type.known) warn(line, EARLY_WARNINGS.type, `Type "${cell("type")}" not recognised; saved as other`);

    const rawCountry = cell("country");
    const country = rawCountry ? countryCode(rawCountry) : null;
    if (rawCountry && !country) warn(line, EARLY_WARNINGS.country, `Country "${rawCountry}" not recognised; saved as null`);

    let website: string | null = null;
    const rawWebsite = cell("website");
    if (rawWebsite) {
      const result = seedWebsite(rawWebsite, name);
      if ("website" in result) website = result.website;
      else warn(line, EARLY_WARNINGS.website, `website "${rawWebsite}" not used: ${result.reason}; saved without it`);
    }

    const rawCount = cell("dealCount");
    const count = /^\d+$/.test(rawCount) ? Number(rawCount) : null;
    if (rawCount && count === null) warn(line, EARLY_WARNINGS.dealCount, `deal count "${rawCount}" is not a whole number; saved as null`);

    const rawLast = cell("lastDeal");
    const last = rawLast ? dealDate(rawLast) : null;
    if (rawLast && !last) warn(line, EARLY_WARNINGS.lastDeal, `Latest deal "${rawLast}" is not YYYY-MM or YYYY-MM-DD; saved as null`);

    const rawApply = cell("apply");
    const apply = rawApply && isWebAddress(rawApply) ? rawApply : null;
    if (rawApply && !apply) warn(line, EARLY_WARNINGS.apply, `Apply link "${rawApply}" is not a web address; saved without it`);

    const startups = splitStartups(cell("startups"));
    const row: EarlyInvestor = {
      line, name, normalizedName, type: type.type, country, website, host: website ? hostOf(website) : null,
      early_startups: startups.length > 0 ? startups : null, early_deal_count: count, last_early_deal: last,
      sector_note: note(cell("sector")), geo_note: note(cell("geography")), apply_url: apply,
    };

    const earlier = (row.host ? byHost.get(row.host) : undefined) ?? byName.get(normalizedName);
    if (earlier) {
      plan.repeats++;
      for (const key of FILLABLE) if (earlier[key] === null && row[key] !== null) (earlier as unknown as Record<string, unknown>)[key] = row[key];
      if (!earlier.host && row.host) earlier.host = row.host;
      if (earlier.host) byHost.set(earlier.host, earlier);
      byName.set(normalizedName, earlier);
      return;
    }
    plan.investors.push(row);
    if (row.host) byHost.set(row.host, row);
    byName.set(normalizedName, row);
  });
  return plan;
}

// --- Matching saved investors ------------------------------------------------

export interface SavedEarly {
  id: string;
  normalized_name: string;
  type: string | null;
  country: string | null;
  website: string | null;
  early_startups: string[] | null;
  early_deal_count: number | null;
  last_early_deal: string | null;
  sector_note: string | null;
  geo_note: string | null;
  apply_url: string | null;
}

export interface EarlySplit {
  inserts: Record<string, unknown>[];
  /** Empty fields to fill; each is saved only if still empty. */
  updates: { id: string; name: string; fills: Record<string, unknown> }[];
  unchanged: number;
  matchedByWebsite: number;
  matchedByName: number;
}

export function earlyInsertRow(inv: EarlyInvestor): Record<string, unknown> {
  return {
    name: inv.name,
    normalized_name: inv.normalizedName,
    type: inv.type,
    country: inv.country,
    website: inv.website,
    status: "unverified",
    check_status: "unchecked",
    early_startups: inv.early_startups,
    early_deal_count: inv.early_deal_count,
    last_early_deal: inv.last_early_deal,
    sector_note: inv.sector_note,
    geo_note: inv.geo_note,
    apply_url: inv.apply_url,
  };
}

/** Match by website host first, then normalized name; saved investors get empty fields filled only. */
export function splitEarly(investors: readonly EarlyInvestor[], saved: readonly SavedEarly[]): EarlySplit {
  const savedByHost = new Map<string, SavedEarly>();
  const savedByName = new Map<string, SavedEarly>();
  for (const s of saved) {
    const host = s.website ? hostOf(s.website) : null;
    if (host && !savedByHost.has(host)) savedByHost.set(host, s);
    savedByName.set(s.normalized_name, s);
  }
  const split: EarlySplit = { inserts: [], updates: [], unchanged: 0, matchedByWebsite: 0, matchedByName: 0 };
  const fillsById = new Map<string, { name: string; fills: Record<string, unknown> }>();
  const matched = new Set<string>();
  for (const inv of investors) {
    const byHost = inv.host ? savedByHost.get(inv.host) : undefined;
    const match = byHost ?? savedByName.get(inv.normalizedName);
    if (!match) {
      split.inserts.push(earlyInsertRow(inv));
      continue;
    }
    if (byHost) split.matchedByWebsite++;
    else split.matchedByName++;
    matched.add(match.id);
    const entry = fillsById.get(match.id) ?? { name: inv.name, fills: {} };
    fillsById.set(match.id, entry);
    const source = { ...inv, type: inv.type } as Record<string, unknown>;
    for (const key of ["type", ...FILLABLE] as const) {
      if (match[key] === null && source[key] !== null && !(key in entry.fills)) entry.fills[key] = source[key];
    }
  }
  for (const id of matched) {
    const entry = fillsById.get(id)!;
    if (Object.keys(entry.fills).length === 0) split.unchanged++;
    else split.updates.push({ id, name: entry.name, fills: entry.fills });
  }
  return split;
}
