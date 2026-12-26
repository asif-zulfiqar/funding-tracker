// npm run import:voice: reading data/voice-deals.csv and deciding what to insert or update.
// Pure functions, so they can be tested. The source URLs are never opened.

import type { VoiceAi } from "../../../shared/constants.ts";
import { normalizeName } from "../collect/names.ts";
import { seedWebsite } from "../verify/vc-firms.ts";
import { hostOf } from "../verify/website.ts";
import { mergeEvidence, mergeStartups, type DealEvidence } from "./evidence.ts";

export const VOICE_DEALS_FILE = "data/voice-deals.csv";
export const DEAL_COLUMNS = ["investor", "investor_country", "investor_website", "startup", "stage", "date", "source_url"] as const;

/** Accelerators and programs, saved as type "other" instead of "vc". */
const OTHER_TYPE = new Set(["Y Combinator", "Alchemist", "Forum Ventures", "Antler"].map(normalizeName));

export const DEAL_REJECTS = {
  noInvestor: "no investor name",
  noStartup: "no startup name",
  noSource: "source_url missing or not a web address",
} as const;

export const DEAL_WARNINGS = {
  website: "investor_website not used (saved without it)",
  country: "investor_country is not a 2-letter code (saved as null)",
  date: "date is not YYYY-MM or YYYY-MM-DD (saved as null)",
  otherCountry: "investor listed with two countries (the first is kept)",
} as const;

export interface DealInvestor {
  name: string;
  normalizedName: string;
  type: "vc" | "other";
  country: string | null;
  /** Site root, or null. */
  website: string | null;
  host: string | null;
  /** The first deal's source; it names the investor. */
  sourceUrl: string;
  startups: string[];
  deals: DealEvidence[];
}

export interface DealsPlan {
  rowsRead: number;
  investors: DealInvestor[];
  deals: number;
  rejects: Map<string, number>;
  warnings: { line: number; kind: string; message: string }[];
}

const bump = (m: Map<string, number>, key: string) => m.set(key, (m.get(key) ?? 0) + 1);

function isWebAddress(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** YYYY-MM or YYYY-MM-DD with a real month and day, else null. */
export function dealDate(raw: string): string | null {
  const m = raw.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : 1];
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? raw : null;
}

/**
 * Plans the import of the deal file (first row = header). Rows are grouped by investor: the
 * same website host, else the same normalized name, is the same investor.
 */
export function planDeals(rows: string[][]): DealsPlan {
  if (rows.length === 0) throw new Error("the file is empty");
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const missing = DEAL_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0) throw new Error(`missing column(s): ${missing.join(", ")}. The first line must be: ${DEAL_COLUMNS.join(",")}`);
  const col = Object.fromEntries(DEAL_COLUMNS.map((c) => [c, header.indexOf(c)])) as Record<(typeof DEAL_COLUMNS)[number], number>;

  const plan: DealsPlan = { rowsRead: rows.length - 1, investors: [], deals: 0, rejects: new Map(), warnings: [] };
  const byHost = new Map<string, DealInvestor>();
  const byName = new Map<string, DealInvestor>();
  const dealKeys = new Map<DealInvestor, Set<string>>();
  const warn = (line: number, kind: string, message: string) => plan.warnings.push({ line, kind, message });

  rows.slice(1).forEach((fields, i) => {
    const line = i + 2;
    const cell = (c: (typeof DEAL_COLUMNS)[number]) => (fields[col[c]] ?? "").trim();
    const name = cell("investor");
    const normalizedName = normalizeName(name);
    const startup = cell("startup");
    const sourceUrl = cell("source_url");
    if (!normalizedName) return bump(plan.rejects, DEAL_REJECTS.noInvestor);
    if (!startup) return bump(plan.rejects, DEAL_REJECTS.noStartup);
    if (!isWebAddress(sourceUrl)) return bump(plan.rejects, DEAL_REJECTS.noSource);

    let country: string | null = null;
    const rawCountry = cell("investor_country").toUpperCase();
    if (rawCountry) {
      if (/^[A-Z]{2}$/.test(rawCountry)) country = rawCountry;
      else warn(line, DEAL_WARNINGS.country, `investor_country "${rawCountry}" is not a 2-letter code; saved as null`);
    }

    let website: string | null = null;
    const rawWebsite = cell("investor_website");
    if (rawWebsite) {
      const result = seedWebsite(rawWebsite, name);
      if ("website" in result) website = result.website;
      else warn(line, DEAL_WARNINGS.website, `website "${rawWebsite}" not used: ${result.reason}; saved without it`);
    }
    const host = website ? hostOf(website) : null;

    const rawDate = cell("date");
    const date = rawDate ? dealDate(rawDate) : null;
    if (rawDate && !date) warn(line, DEAL_WARNINGS.date, `date "${rawDate}" is not YYYY-MM or YYYY-MM-DD; saved as null`);

    let investor = (host ? byHost.get(host) : undefined) ?? byName.get(normalizedName);
    if (!investor) {
      investor = {
        name, normalizedName, type: OTHER_TYPE.has(normalizedName) ? "other" : "vc", country, website, host,
        sourceUrl, startups: [], deals: [],
      };
      plan.investors.push(investor);
      dealKeys.set(investor, new Set());
    } else {
      if (!investor.website && website) {
        investor.website = website;
        investor.host = host;
      }
      if (country && investor.country && investor.country !== country) {
        warn(line, DEAL_WARNINGS.otherCountry, `${name} is listed under ${investor.country} and ${country}; ${investor.country} is kept`);
      } else if (country && !investor.country) investor.country = country;
    }
    if (investor.host) byHost.set(investor.host, investor);
    byName.set(normalizedName, investor);

    const deal: DealEvidence = { kind: "deal", startup, stage: cell("stage") || null, date, source_url: sourceUrl };
    const before = investor.deals.length;
    investor.deals = mergeEvidence(investor.deals, [deal]).list as DealEvidence[];
    if (investor.deals.length > before) plan.deals++;
    investor.startups = mergeStartups(investor.startups, [startup]).list;
  });
  return plan;
}

// --- Matching saved investors ------------------------------------------------

export interface SavedInvestor {
  id: string;
  normalized_name: string;
  type: string | null;
  country: string | null;
  website: string | null;
  source_url: string | null;
  voice_ai: VoiceAi;
  voice_startups: string[] | null;
  voice_evidence: unknown;
}

export interface DealUpdate {
  id: string;
  name: string;
  /** Empty fields to fill; each is saved only if still empty. */
  fills: Record<string, unknown>;
  /** voice_ai, voice_startups and voice_evidence, only what changes. */
  voice: Record<string, unknown>;
}

export interface DealsSplit {
  inserts: Record<string, unknown>[];
  updates: DealUpdate[];
  unchanged: number;
  matchedByWebsite: number;
  matchedByName: number;
}

export function dealInsertRow(inv: DealInvestor): Record<string, unknown> {
  return {
    name: inv.name,
    normalized_name: inv.normalizedName,
    type: inv.type,
    country: inv.country,
    website: inv.website,
    source_url: inv.sourceUrl,
    status: "unverified",
    check_status: "unchecked",
    voice_ai: "yes",
    voice_startups: inv.startups,
    voice_evidence: inv.deals,
  };
}

/**
 * Matches each investor to a saved one, by website host first, then by normalized name.
 * Saved investors get their empty fields filled and the voice data merged; new ones are
 * inserted. Running it again with the same file changes nothing.
 */
export function splitDeals(investors: readonly DealInvestor[], saved: readonly SavedInvestor[]): DealsSplit {
  const savedByHost = new Map<string, SavedInvestor>();
  const savedByName = new Map<string, SavedInvestor>();
  for (const s of saved) {
    const host = s.website ? hostOf(s.website) : null;
    if (host && !savedByHost.has(host)) savedByHost.set(host, s);
    savedByName.set(s.normalized_name, s);
  }

  // Working copies, so two file investors that match the same saved row are merged.
  const work = new Map<string, { name: string; original: SavedInvestor; current: SavedInvestor }>();
  const split: DealsSplit = { inserts: [], updates: [], unchanged: 0, matchedByWebsite: 0, matchedByName: 0 };
  for (const inv of investors) {
    const byHost = inv.host ? savedByHost.get(inv.host) : undefined;
    const match = byHost ?? savedByName.get(inv.normalizedName);
    if (!match) {
      split.inserts.push(dealInsertRow(inv));
      continue;
    }
    if (byHost) split.matchedByWebsite++;
    else split.matchedByName++;
    let entry = work.get(match.id);
    if (!entry) {
      entry = { name: inv.name, original: match, current: { ...match } };
      work.set(match.id, entry);
    }
    const c = entry.current;
    if (c.type === null) c.type = inv.type;
    if (c.country === null && inv.country) c.country = inv.country;
    if (c.website === null && inv.website) c.website = inv.website;
    if (c.source_url === null) c.source_url = inv.sourceUrl;
    c.voice_ai = "yes";
    c.voice_startups = mergeStartups(c.voice_startups, inv.startups).list;
    c.voice_evidence = mergeEvidence(c.voice_evidence, inv.deals).list;
  }

  for (const [id, { name, original: o, current: c }] of work) {
    const fills: Record<string, unknown> = {};
    for (const key of ["type", "country", "website", "source_url"] as const) {
      if (o[key] === null && c[key] !== null) fills[key] = c[key];
    }
    const voice: Record<string, unknown> = {};
    if (o.voice_ai !== "yes") voice.voice_ai = "yes";
    if ((c.voice_startups?.length ?? 0) > (o.voice_startups?.length ?? 0)) voice.voice_startups = c.voice_startups;
    const savedCount = Array.isArray(o.voice_evidence) ? o.voice_evidence.length : 0;
    if ((c.voice_evidence as unknown[]).length > savedCount) voice.voice_evidence = c.voice_evidence;
    if (Object.keys(fills).length === 0 && Object.keys(voice).length === 0) split.unchanged++;
    else split.updates.push({ id, name, fills, voice });
  }
  return split;
}
