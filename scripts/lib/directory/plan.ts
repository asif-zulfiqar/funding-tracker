// Turns the rows of an investor list into investors to save. Every row ends up as an
// investor, merged into another row's investor, or skipped with a reason: never dropped
// silently. Missing stage, AI, B2B or geography is no reason to skip. Pure functions.

import { INVESTOR_STAGES, type InvestorStage, type InvestorType } from "../../../shared/constants.ts";
import { normalizeName } from "../../../shared/lib/collect/names.ts";
import { cleanWebsite } from "../../../shared/lib/import/websites.ts";
import { stagesIn, type DirectoryEntry, type DirectoryValues } from "../../../shared/lib/directory/claims.ts";
import { canonical, isContactHeader, known, linkedinPersonKey, linkedinUrl, scrub } from "./clean.ts";
import { countryToCode } from "../../../shared/lib/directory/countries.ts";
import { detectFormat, headerKey, headerName, parseMap, type FormatName, type MapField } from "./formats.ts";

export const SKIPS = {
  empty: "empty row",
  header: "header row repeated inside the file",
  noName: "no investor name",
  test: "looks like a test entry (one-letter answers)",
  samePersonName: "another person has the same name (names are unique in the database)",
  unsurePerson: "a saved person has the same name; cannot tell if it is the same person",
  firmName: "a firm with the same name is already there",
} as const;

export const WARNINGS = {
  website: "website not used (a social, directory or profile address); saved without it",
  personWebsite: "person's website kept in directory_data only (it may be the employer's)",
  country: "country not recognised; saved as null",
  linkedin: "LinkedIn address not usable; kept in directory_data only",
  contact: "email or phone number removed",
  type: "type not recognised; saved as other",
} as const;

export interface DirInvestor {
  name: string;
  normalizedName: string;
  /** People never match by website: the site may be their employer's. */
  person: boolean;
  type: InvestorType | null;
  country: string | null;
  website: string | null;
  host: string | null;
  linkedin_url: string | null;
  source_url: string | null;
  stages: InvestorStage[] | null;
  verticals: string[] | null;
  check_size: string | null;
  leads_rounds: string | null;
  cold_investments: string | null;
  founder_notes: string | null;
  geo_note: string | null;
  contact_names: string[] | null;
  entry: DirectoryEntry;
}

export interface DirPlan {
  format: FormatName;
  rowsRead: number;
  investors: DirInvestor[];
  /** Rows merged into an earlier row's investor. */
  merged: number;
  skips: Map<string, number>;
  warnings: Map<string, number>;
}

export const bump = (m: Map<string, number>, key: string, n = 1) => m.set(key, (m.get(key) ?? 0) + n);

/** Items of both lists, repeats (ignoring case) left out; the first spelling is kept. */
export function union<T extends string>(a: readonly T[] | null, b: readonly T[] | null): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (const v of [...(a ?? []), ...(b ?? [])]) {
    const k = v.trim().toLowerCase();
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(v);
    }
  }
  return out;
}
const orNull = <T>(list: T[]) => (list.length > 0 ? list : null);

/** One entry with the rows and values of both; repeated rows are kept once. */
export function mergeEntry(a: DirectoryEntry, b: DirectoryEntry): DirectoryEntry {
  const rows = [...(a.rows ?? [])];
  const seen = new Set(rows.map(canonical));
  for (const row of b.rows) {
    const k = canonical(row);
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push(row);
  }
  const values: DirectoryValues = { ...a.values };
  for (const key of Object.keys(b.values) as (keyof DirectoryValues)[]) values[key] = union(values[key] ?? null, b.values[key] ?? null);
  return { format: a.format, rows, values };
}

// --- Reading one row -----------------------------------------------------------

const NO_FUND = /^((an? )?(individual|independent|personal|private|self|myself)( angel)?( investor)?|angels?( investors?| syndicate)?|syndicate|vc( fund)?|venture capital( fund)?|fund|(vc )?family office|none|no|n a|na)$/;

/**
 * The fund in a "fund or syndicate" cell, or null when it names none ("Individual Angel",
 * "VC Fund", an email, a profile link): then the row is a person.
 */
export function fundName(raw: string): string | null {
  const v = raw
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/^\s*(vc|fund|vc fund|angel syndicate)\s*:\s*/i, "")
    .replace(/\s*\/\s*(individual|angel)\s*$/i, "")
    .replace(/\s+/g, " ")
    .replace(/[\s:,;/-]+$/, "")
    .trim();
  const plain = normalizeName(v);
  if (!plain || NO_FUND.test(plain)) return null;
  if (v.includes("[email removed]") || /linkedin\.com\//i.test(v)) return null;
  if (/^(individual|both)\b/i.test(v)) return null; // "Individual, Founders Factory"
  if (/^(scout|partner|investor|principal)\b.* at /i.test(v)) return null;
  return v;
}

const FIRM_WORDS = /\b(ventures?|capital|partners|fund|vc)\b/i;
const ANGEL_GROUP = /\bangels?\b|\bsyndicate\b/i;

function mappedType(raw: string): { type: InvestorType; known: boolean } {
  if (/\b(angel (group|network|syndicate)|syndicate|accelerator|incubator|studio)\b/i.test(raw)) return { type: "other", known: true };
  if (/\b(angels?|person|people|individual|operator|solo)\b/i.test(raw)) return { type: "angel", known: true };
  if (/\b(vc|venture|ventures|fund|funds|firm|micro ?vc)\b/i.test(raw)) return { type: "vc", known: true };
  return { type: "other", known: /\bother\b/i.test(raw) };
}

const split = (raw: string, sep: RegExp) => orNull(union(raw.split(sep).map((s) => s.trim()).filter((s) => s && !/^(etc\.?|other)$/i.test(s)), null));
const LIST = /[,;|\n]/;

function stagesOf(texts: readonly string[] | null): InvestorStage[] | null {
  const found = new Set((texts ?? []).flatMap(stagesIn));
  return orNull(INVESTOR_STAGES.filter((s) => found.has(s)));
}

function firstUrl(raw: string): string | null {
  const m = /https?:\/\/[^\s;,]+/i.exec(raw);
  return m && URL.canParse(m[0]) ? m[0] : null;
}

/** Plans the import (first row = header). map: --map, for files that are not a known format. */
export function planDirectory(rows: string[][], map: string | null = null): DirPlan {
  if (rows.length === 0) throw new Error("the file is empty");
  const header = rows[0].map(headerName);
  const mapped = map === null ? null : parseMap(map, header);
  const format: FormatName | null = mapped ? "mapped" : detectFormat(header);
  if (!format) throw new Error("unknown format: no known set of headers. Use --map");
  // Two columns with one header are both kept in the original row.
  const names = header.map((h, i) => (header.indexOf(h) === i ? h || `column ${i + 1}` : `${h || "column"} (${i + 1})`));
  const index = new Map(header.map((h, i): [string, number] => [headerKey(h), i]).reverse());
  const dropped = header.map(isContactHeader);

  const plan: DirPlan = { format, rowsRead: rows.length - 1, investors: [], merged: 0, skips: new Map(), warnings: new Map() };
  const firmsByHost = new Map<string, DirInvestor>();
  const firmsByName = new Map<string, DirInvestor>();
  const peopleByLinkedin = new Map<string, DirInvestor>();
  const peopleByName = new Map<string, DirInvestor>();

  for (const fields of rows.slice(1)) {
    if (fields.every((f) => f.trim() === "")) {
      bump(plan.skips, SKIPS.empty);
      continue;
    }
    if (header.filter(Boolean).length > 1 && header.every((h, i) => headerKey(h) === headerKey(fields[i] ?? ""))) {
      bump(plan.skips, SKIPS.header);
      continue;
    }

    let removed = false;
    const clean = header.map((h, i) => {
      const s = scrub((fields[i] ?? "").trim(), h);
      if (s.removed || (dropped[i] && s.text)) removed = true;
      return dropped[i] ? "" : s.text;
    });
    const cell = (h: string) => clean[index.get(headerKey(h)) ?? -1] ?? "";
    const at = (f: MapField) => clean[mapped?.get(f) ?? -1] ?? "";
    const original = Object.fromEntries(names.map((h, i): [string, string] => [h, clean[i]]).filter(([, v]) => v !== ""));

    const inv: DirInvestor = {
      name: "", normalizedName: "", person: false, type: "vc", country: null, website: null, host: null, linkedin_url: null, source_url: null,
      stages: null, verticals: null, check_size: null, leads_rounds: null, cold_investments: null, founder_notes: null, geo_note: null,
      contact_names: null, entry: { format, rows: [original], values: {} },
    };
    let rawWebsite = "";
    let rawCountry = "";
    let rawLinkedin = "";
    const values = inv.entry.values;
    const setValue = (key: keyof DirectoryValues, list: string[] | null) => {
      if (list) values[key] = list;
    };

    if (format === "no_warm_intro") {
      const person = known(cell("Investor name")) ?? "";
      const rawFund = cell("VC fund or Angel Syndicate name");
      const geography = known(cell("Geography"));
      const notes = known(cell("Additional notes for founders"));
      if (geography?.length === 1 && notes?.length === 1) {
        bump(plan.skips, SKIPS.test);
        continue;
      }
      const fund = fundName(rawFund);
      if (fund) {
        inv.name = fund;
        inv.type = ANGEL_GROUP.test(fund) ? "other" : "vc";
        if (person && normalizeName(person) !== normalizeName(fund)) inv.contact_names = [person];
      } else {
        inv.name = person;
        // "Mood Fund" with "VC Fund" as its fund is a firm, not a person.
        inv.person = !FIRM_WORDS.test(person);
        inv.type = inv.person ? "angel" : "vc";
        if (/linkedin\.com\/in\//i.test(rawFund)) rawLinkedin = rawFund;
      }
      const stage = split(cell("Preferred start-up stage"), LIST);
      inv.verticals = split(cell("Investment verticals"), LIST);
      inv.stages = stagesOf(stage);
      inv.check_size = known(cell("Check size range"));
      inv.leads_rounds = known(cell("Do you lead rounds?"));
      inv.cold_investments = known(cell("# of cold outreach investments made"));
      inv.founder_notes = notes;
      inv.geo_note = geography?.slice(0, 500) ?? null;
      setValue("stage", stage);
      setValue("verticals", inv.verticals);
      setValue("geography", geography ? [geography] : null);
    } else if (format === "active_pre_seed") {
      inv.name = cell("Name");
      rawWebsite = cell("Website");
      const about = known(cell("About"));
      // Only stages the text names; "growth" there is mostly "product-led growth".
      inv.stages = orNull((stagesOf(about ? [about] : null) ?? []).filter((s) => s !== "growth"));
      setValue("about", about ? [about] : null);
    } else if (format === "saas_angels") {
      // The company, its website and industry belong to the person's job, not to an investment firm.
      inv.name = `${cell("First Name")} ${cell("Last Name")}`;
      inv.person = true;
      inv.type = "angel";
      rawLinkedin = cell("Person Linkedin Url");
      rawCountry = cell("Country");
    } else if (format === "seed_funds") {
      inv.name = cell("Name");
      inv.type = mappedType(cell("Type")).type;
      inv.person = inv.type === "angel";
      rawWebsite = cell("Website");
      rawCountry = cell("Country");
      const stage = split(cell("Stage"), LIST);
      inv.stages = stagesOf(stage);
      inv.verticals = split(cell("Verticals"), LIST);
      inv.source_url = firstUrl(cell("Proof"));
      setValue("stage", stage);
      setValue("verticals", inv.verticals);
    } else {
      inv.name = at("name") || `${at("first_name")} ${at("last_name")}`;
      inv.type = null;
      if (at("type")) {
        const t = mappedType(at("type"));
        inv.type = t.type;
        if (!t.known) bump(plan.warnings, WARNINGS.type);
      }
      inv.person = inv.type === "angel";
      rawWebsite = at("website");
      rawCountry = at("country");
      rawLinkedin = at("linkedin");
      const stage = split(at("stage"), LIST);
      inv.stages = stagesOf(stage);
      inv.verticals = split(at("verticals"), LIST);
      inv.check_size = known(at("check_size"));
      inv.leads_rounds = known(at("leads"));
      inv.founder_notes = known(at("notes"));
      if (!inv.person) inv.contact_names = split(at("contact"), LIST);
      setValue("stage", stage);
      setValue("verticals", inv.verticals);
    }

    inv.name = known(inv.name, 200) ?? "";
    inv.normalizedName = normalizeName(inv.name);
    if (!inv.normalizedName || inv.name.includes(" removed]")) {
      bump(plan.skips, SKIPS.noName);
      continue;
    }
    if (removed) bump(plan.warnings, WARNINGS.contact);
    if (rawCountry) {
      inv.country = countryToCode(rawCountry);
      if (!inv.country) bump(plan.warnings, WARNINGS.country);
    }
    if (rawLinkedin) {
      inv.linkedin_url = linkedinUrl(rawLinkedin);
      if (inv.person && !linkedinPersonKey(inv.linkedin_url)) inv.linkedin_url = null;
      if (!inv.linkedin_url) bump(plan.warnings, WARNINGS.linkedin);
    }
    if (rawWebsite && inv.person) bump(plan.warnings, WARNINGS.personWebsite);
    else if (rawWebsite) {
      const site = cleanWebsite(rawWebsite, inv.name);
      if (site.ok) {
        inv.website = site.website;
        inv.host = site.host;
      } else bump(plan.warnings, WARNINGS.website);
    }

    // Repeats inside the file.
    if (inv.person) {
      const link = linkedinPersonKey(inv.linkedin_url);
      const byLink = link ? peopleByLinkedin.get(link) : undefined;
      const byName = peopleByName.get(inv.normalizedName);
      if (!byLink && byName && differentPeople(byName, inv)) {
        bump(plan.skips, SKIPS.samePersonName);
        continue;
      }
      const same = mergeInto(plan, byLink ?? byName, inv);
      const sameLink = linkedinPersonKey(same.linkedin_url);
      if (sameLink) peopleByLinkedin.set(sameLink, same);
      if (!peopleByName.has(inv.normalizedName)) peopleByName.set(inv.normalizedName, same);
    } else {
      const same = mergeInto(plan, (inv.host ? firmsByHost.get(inv.host) : undefined) ?? firmsByName.get(inv.normalizedName), inv);
      if (same.host) firmsByHost.set(same.host, same);
      if (inv.host && !firmsByHost.has(inv.host)) firmsByHost.set(inv.host, same);
      if (!firmsByName.has(inv.normalizedName)) firmsByName.set(inv.normalizedName, same);
    }
  }
  return plan;
}

/** True when two people with the same name are shown to be different: other profile, or other country. */
export function differentPeople(a: { linkedin_url: string | null; country: string | null }, b: { linkedin_url: string | null; country: string | null }): boolean {
  const la = linkedinPersonKey(a.linkedin_url);
  const lb = linkedinPersonKey(b.linkedin_url);
  if (la && lb) return la !== lb;
  return a.country !== null && b.country !== null && a.country !== b.country;
}

const SCALARS = ["type", "country", "website", "host", "linkedin_url", "source_url", "check_size", "leads_rounds", "cold_investments", "founder_notes", "geo_note"] as const;
const LISTS = ["stages", "verticals", "contact_names"] as const;

/** Merges a row into the earlier investor, or adds it as a new one. Lists are combined; other fields keep the first value. */
function mergeInto(plan: DirPlan, earlier: DirInvestor | undefined, inv: DirInvestor): DirInvestor {
  if (!earlier) {
    plan.investors.push(inv);
    return inv;
  }
  plan.merged++;
  const e = earlier as unknown as Record<string, unknown>;
  const hadWebsite = earlier.website !== null;
  for (const key of SCALARS) if (e[key] === null && !(key === "host" && hadWebsite)) e[key] = inv[key];
  for (const key of LISTS) e[key] = orNull(union(earlier[key], inv[key]));
  earlier.entry = mergeEntry(earlier.entry, inv.entry);
  return earlier;
}
