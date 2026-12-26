// The investor list formats, found from their header names (case, spaces, a byte-order mark
// and a trailing colon are ignored), and --map for any other file.

export const FORMATS = {
  no_warm_intro: {
    label: "No Warm Intro",
    required: ["Investor name", "VC fund or Angel Syndicate name", "Investment verticals", "Preferred start-up stage", "Geography"],
  },
  active_pre_seed: { label: "Active Pre-Seed", required: ["Name", "About", "Website", "Portfolio", "Location"] },
  saas_angels: { label: "SaaS Angels", required: ["First Name", "Last Name", "Company Name for Emails", "Person Linkedin Url"] },
  seed_funds: { label: "Directory investors", required: ["Name", "Type", "Website", "Stage", "Verticals", "Source", "Proof"] },
} as const;
export type KnownFormat = keyof typeof FORMATS;
export type FormatName = KnownFormat | "mapped";

/** Files npm run import:all looks for in data/, in order: lists with websites first, so later lists match them. */
export const KNOWN_FILES: readonly { file: string; source: string }[] = [
  { file: "data/directory-investors.csv", source: "Seed fund lists" },
  { file: "data/active-preseed.csv", source: "Active Pre-Seed" },
  { file: "data/no-warm-intro.csv", source: "No Warm Intro" },
  { file: "data/saas-angels.csv", source: "SaaS Angels" },
];

export const headerKey = (h: string) => h.replace(/\uFEFF/g, "").replace(/\s+/g, "").replace(/:+$/, "").toLowerCase();
export const headerName = (h: string) => h.replace(/\uFEFF/g, "").replace(/\s+/g, " ").trim().replace(/\s*:+$/, "");

export function detectFormat(header: readonly string[]): KnownFormat | null {
  const keys = new Set(header.map(headerKey));
  for (const name of Object.keys(FORMATS) as KnownFormat[]) if (FORMATS[name].required.every((h) => keys.has(headerKey(h)))) return name;
  return null;
}

/** Fields --map can fill. Geography is left out: only No Warm Intro's column is trusted for it. */
export const MAP_FIELDS = [
  "name", "first_name", "last_name", "type", "website", "stage", "verticals", "check_size", "country", "linkedin", "contact", "leads", "notes",
] as const;
export type MapField = (typeof MAP_FIELDS)[number];

/** "name=Header,website=Header": a header may hold commas and equals signs. */
export function parseMap(raw: string, header: readonly string[]): Map<MapField, number> {
  const keys = header.map(headerKey);
  const map = new Map<MapField, number>();
  for (const part of raw.split(new RegExp(`,(?=\\s*(?:${MAP_FIELDS.join("|")})\\s*=)`))) {
    const eq = part.indexOf("=");
    const field = part.slice(0, eq).trim() as MapField;
    if (eq < 1 || !MAP_FIELDS.includes(field)) throw new Error(`--map "${part.trim()}" is not field=Header. Fields: ${MAP_FIELDS.join(", ")}`);
    if (map.has(field)) throw new Error(`--map gives ${field} twice`);
    const index = keys.indexOf(headerKey(part.slice(eq + 1)));
    if (index < 0) throw new Error(`--map: the file has no column "${part.slice(eq + 1).trim()}"`);
    map.set(field, index);
  }
  if (!map.has("name") && !map.has("first_name")) throw new Error("--map needs name=Header (or first_name=Header,last_name=Header)");
  return map;
}
