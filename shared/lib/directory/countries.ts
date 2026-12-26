// Any country name -> its two-letter code (investors.country), or null. Names come from
// Node's built-in country list, plus a few other spellings. Nothing is guessed.

import { countryCode } from "../qualify/early.ts";

const ALIASES: Record<string, string> = {
  "hong kong": "HK", macau: "MO", macao: "MO", "republic of the union of myanmar": "MM", myanmar: "MM", burma: "MM",
  turkey: "TR", "czech republic": "CZ", "south korea": "KR", korea: "KR", "republic of korea": "KR", russia: "RU",
  "russian federation": "RU", "viet nam": "VN", "ivory coast": "CI", palestine: "PS", scotland: "GB", wales: "GB",
  "northern ireland": "GB", holland: "NL", "the netherlands": "NL", "the bahamas": "BS", macedonia: "MK",
  "republic of ireland": "IE", "people's republic of china": "CN", congo: "CG",
};
// Codes in the built-in list that are not countries.
const NOT_COUNTRIES = new Set(["EU", "EZ", "UN", "ZZ", "QO", "XA", "XB", "AC", "CP", "CQ", "DG", "EA", "IC", "TA"]);

const key = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}+/gu, "").replace(/[’]/g, "'").replace(/&/g, "and").replace(/\s+/g, " ").trim().toLowerCase();

function buildNames(): { names: Map<string, string>; codes: Set<string> } {
  const names = new Map<string, string>();
  const codes = new Set<string>();
  const display = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (const a of letters) {
    for (const b of letters) {
      const code = a + b;
      // An old code (BU) is a newer one's (MM) second name: only current codes are used.
      if (NOT_COUNTRIES.has(code) || new Intl.Locale(`und-${code}`).region !== code) continue;
      const name = display.of(code);
      if (!name || name === code) continue;
      codes.add(code);
      names.set(key(name), code);
    }
  }
  for (const [name, code] of Object.entries(ALIASES)) names.set(name, code);
  return { names, codes };
}
const { names, codes } = buildNames();

/** Every known country name in lower case, with its code. */
export const COUNTRY_NAMES: ReadonlyMap<string, string> = names;

export function countryToCode(raw: string): string | null {
  const code = countryCode(raw);
  if (code) return codes.has(code) ? code : null;
  return names.get(key(raw).replace(/^the /, "")) ?? names.get(key(raw)) ?? null;
}
