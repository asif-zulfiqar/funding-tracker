// What an investor list says about an investor, read from investors.directory_data for the
// fit rules (source "directory"), the statistics and the exports. Claims only: a list is
// never a check of the investor's own website.
//
// directory_data is { "<source>": { format, rows: [original rows], values } }, where values
// holds the texts of the columns the rules use. Geography is only ever set by the format
// "no_warm_intro", whose Geography column says where the investor invests. A head office,
// city, state or country is never an investment geography.

import type { InvestorStage } from "../../../shared/constants.ts";
import { isPlainObject } from "../collect/json.ts";
import { STAGE_PATTERNS } from "../verify/answers.ts";
import { readGeography, type DirectoryGeo } from "./geography.ts";

export interface DirectoryValues {
  stage?: string[];
  verticals?: string[];
  /** Investment geography: format no_warm_intro only. */
  geography?: string[];
  /** The list's own description of the investor. */
  about?: string[];
}

export interface DirectoryEntry {
  format: string;
  /** Original rows, without emails and phone numbers. */
  rows: Record<string, string>[];
  values: DirectoryValues;
}

export interface DirectoryPoint<V extends string> {
  value: V;
  /** The list it comes from. */
  from: string;
  text: string;
}

export interface DirectoryClaims {
  early: DirectoryPoint<"yes"> | null;
  ai: DirectoryPoint<"yes"> | null;
  b2b: DirectoryPoint<"yes"> | null;
  geography: DirectoryPoint<DirectoryGeo> | null;
}

const FIRST_CHECK = /\bidea\b|\bfirst[- ]che(ck|que)\b/i;
const AI = /\bai\b|\bartificial intelligence\b|\bmachine learning\b/i;
const B2B = /\bb2b\b|\bsaas\b|\benterprise software\b/i;

/** The stages a text names. Idea / first check is early, but has no stage of its own. */
export function stagesIn(text: string): InvestorStage[] {
  const t = text.toLowerCase().replace(/\b(pre|post)[- ]series [a-z]\b/g, " ").replace(/\bpost[- ]seed\b/g, " ");
  const withoutPreSeed = t.replace(/pre[- ]?seed/g, " ");
  return (Object.keys(STAGE_PATTERNS) as InvestorStage[]).filter((s) => STAGE_PATTERNS[s].test(s === "seed" ? withoutPreSeed : t));
}

const isEarly = (text: string) => FIRST_CHECK.test(text) || stagesIn(text).some((s) => s === "pre_seed" || s === "seed");
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function readClaims(directoryData: unknown): DirectoryClaims {
  const out: DirectoryClaims = { early: null, ai: null, b2b: null, geography: null };
  if (!isPlainObject(directoryData)) return out;
  const geo: { from: string; text: string }[] = [];
  for (const from of Object.keys(directoryData).sort()) {
    const entry = directoryData[from];
    if (!isPlainObject(entry) || !isPlainObject(entry.values)) continue;
    const about = strings(entry.values.about);
    const first = (texts: string[], test: (t: string) => boolean) => {
      const text = texts.find(test);
      return text === undefined ? null : { value: "yes" as const, from, text: text.slice(0, 200) };
    };
    out.early ??= first([...strings(entry.values.stage), ...about], isEarly);
    out.ai ??= first([...strings(entry.values.verticals), ...about], (t) => AI.test(t));
    out.b2b ??= first([...strings(entry.values.verticals), ...about], (t) => B2B.test(t));
    if (entry.format === "no_warm_intro") geo.push(...strings(entry.values.geography).map((text) => ({ from, text })));
  }
  // Contacts of one fund may each name another place: together they decide.
  const text = geo.map((g) => g.text).join("; ");
  const value = readGeography(text);
  if (value) out.geography = { value, from: geo[0].from, text: text.slice(0, 200) };
  return out;
}

/** The first non-empty cell with one of these headers in the original rows, for exports. */
export function rowValue(directoryData: unknown, headers: readonly string[]): string | null {
  if (!isPlainObject(directoryData)) return null;
  const wanted = headers.map((h) => h.toLowerCase());
  for (const entry of Object.values(directoryData)) {
    if (!isPlainObject(entry) || !Array.isArray(entry.rows)) continue;
    for (const row of entry.rows) {
      if (!isPlainObject(row)) continue;
      for (const [h, v] of Object.entries(row)) if (typeof v === "string" && v && wanted.includes(h.toLowerCase())) return v;
    }
  }
  return null;
}
