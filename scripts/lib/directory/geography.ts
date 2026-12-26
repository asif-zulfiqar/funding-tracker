// Reads the free text of a list's Geography column ("where do you invest").
// - global: says worldwide, anywhere, geo-agnostic
// - multi_region: names several countries or regions
// - limited: names exactly one state, country or region (several states or cities of one
//   country are that one country)
// - null: empty, or not clear enough to decide. Never guessed.

import { COUNTRY_NAMES } from "./countries.ts";

export type DirectoryGeo = "global" | "multi_region" | "limited";

const GLOBAL = /\b(global|globally|worldwide|world-wide|internationally|borderless|everywhere|around the world|geo(graphy)?[- ]agnostic|location[- ]agnostic|anywhere(?! (in|except|within|across)\b)|anywhere in the world)\b/i;
const SEVERAL = /\b(developed world|developed markets|emerging markets|oecd|(speaking|multiple|several|many) (countries|regions|continents))\b/i;
// One place with one of these words is a preference, not a limit.
const NOT_A_LIMIT = /\b(especially|open|preference|prefer|preferred)\b/i;

// Word -> the country or region it stands for.
const PLACES: Record<string, string> = {
  europe: "Europe", european: "Europe", eu: "Europe", "pan-europe": "Europe",
  "western europe": "Western Europe", "eastern europe": "CEE", "central/eastern europe": "CEE",
  "central and eastern europe": "CEE", cee: "CEE", dach: "DACH", nordics: "Nordics", nordic: "Nordics", scandinavia: "Nordics",
  baltics: "Baltics", balkans: "Balkans", caucasus: "Caucasus", benelux: "Benelux", "adriatic region": "Adriatic",
  "north america": "North America", "latin america": "Latin America", "latin american": "Latin America", latam: "Latin America", "south america": "Latin America",
  "central america": "Central America", americas: "Americas", africa: "Africa", african: "Africa", "sub-saharan africa": "Africa",
  "middle east": "Middle East", mena: "Middle East", gcc: "Middle East", asia: "Asia", apac: "Asia", "asia pacific": "Asia",
  "southeast asia": "Southeast Asia", "south east asia": "Southeast Asia", "south asia": "South Asia", oceania: "Oceania", emea: "EMEA",
  "u.s.": "US", "u.s": "US", usa: "US", "u.s.a.": "US", american: "US", uk: "GB", "u.k.": "GB", england: "GB", britain: "GB",
  uae: "AE", ksa: "SA", indian: "IN",
  // parts of the US
  midwest: "US", "mid-west": "US", southwest: "US", southeast: "US", northeast: "US", "mid-atlantic": "US", mountains: "US", south: "US",
  "pacific northwest": "US", pnw: "US", "west coast": "US", "east coast": "US", "intermountain west": "US", "new england": "US",
  "bay area": "US", "silicon valley": "US", "san francisco": "US", "new york": "US", nyc: "US", "new york city": "US", socal: "US",
  "southern california": "US", "los angeles": "US", boston: "US", chicago: "US", austin: "US", seattle: "US", miami: "US", denver: "US",
  atlanta: "US", philadelphia: "US", "saint louis": "US", "st. louis": "US", "st louis": "US", detroit: "US", houston: "US", dallas: "US",
  // other cities
  london: "GB", toronto: "CA", vancouver: "CA", montreal: "CA", paris: "FR", berlin: "DE", munich: "DE", kyiv: "UA", dubai: "AE",
  "abu dhabi": "AE", riyadh: "SA", doha: "QA", karachi: "PK", lahore: "PK", islamabad: "PK", "tel aviv": "IL", sydney: "AU",
  melbourne: "AU", bangalore: "IN", bengaluru: "IN", mumbai: "IN", delhi: "IN", stockholm: "SE", amsterdam: "NL", tokyo: "JP",
};
const US_STATES = [
  "alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut", "delaware", "florida", "hawaii", "idaho",
  "illinois", "indiana", "iowa", "kansas", "kentucky", "louisiana", "maine", "maryland", "massachusetts", "michigan", "minnesota",
  "mississippi", "missouri", "montana", "nebraska", "nevada", "new hampshire", "new jersey", "new mexico", "north carolina",
  "north dakota", "ohio", "oklahoma", "oregon", "pennsylvania", "rhode island", "south carolina", "south dakota", "tennessee", "texas",
  "utah", "vermont", "virginia", "washington", "west virginia", "wisconsin", "wyoming",
];
const UPPER: Record<string, string> = { US: "US", SF: "US", LA: "US", NY: "US", SEA: "SEA" }; // only as capitals

const LOWER = new Map<string, string>([...COUNTRY_NAMES, ...US_STATES.map((s): [string, string] => [s, "US"]), ...Object.entries(PLACES)]);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Longest first, so "western europe" is read before "europe" and "new mexico" before "mexico".
const LOWER_RE = new RegExp(`(?<![\\p{L}\\p{N}])(${[...LOWER.keys()].sort((a, b) => b.length - a.length).map(escape).join("|")})(?![\\p{L}\\p{N}])`, "gu");
const UPPER_RE = /(?<![\p{L}\p{N}])(US|SF|LA|NY|SEA)(?![\p{L}\p{N}])/gu;

function placesIn(text: string): string[] {
  const found: string[] = [];
  const rest = text.replace(UPPER_RE, (m) => {
    found.push(UPPER[m]);
    return "\u0000";
  });
  for (const m of rest.toLowerCase().matchAll(LOWER_RE)) found.push(LOWER.get(m[1]) as string);
  return found;
}

export function readGeography(raw: string): DirectoryGeo | null {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (GLOBAL.test(text)) return "global";
  const places = new Set(placesIn(text));
  // SEA is Southeast Asia or Seattle: it never decides the answer.
  const unsure = places.delete("SEA");
  if (places.size >= 2 || SEVERAL.test(text)) return "multi_region";
  if (places.size === 0 || unsure || NOT_A_LIMIT.test(text)) return null;
  // A part that names no known place may be another country: then it is not clear.
  const parts = text.split(/central\/eastern|[,;/+&()]|\band\b|\bor\b/i).filter((p) => /\p{L}{4,}/u.test(p));
  return parts.every((p) => placesIn(p).length > 0) ? "limited" : null;
}
