// VC firm rows: import plan for data/vc-seed.csv, export rows for data/vc-firms.csv,
// and the --countries match. Pure functions, so they can be tested.

import { COUNTRIES, type CheckStatus, type CountryCode } from "../../../shared/constants.ts";
import { normalizeName } from "../collect/names.ts";
import { cleanWebsite } from "../import/websites.ts";
import { websiteRejection } from "./website.ts";

// --- Import ----------------------------------------------------------------

export interface SeedRow {
  line: number;
  name: string;
  normalizedName: string;
  country: string;
  sourceUrl: string | null;
  /** Site root from the optional website column, or null. */
  website: string | null;
}

export interface ExistingFirm {
  id: string;
  website: string | null;
}

export interface ImportPlan {
  toInsert: SeedRow[];
  duplicatesInDatabase: SeedRow[];
  duplicatesInFile: SeedRow[];
  /** Firms already saved without a website, to which the file gives one. */
  websiteFills: { id: string; name: string; website: string }[];
  invalid: { line: number; reason: string }[];
  warnings: { line: number; message: string }[];
}

const REQUIRED_COLUMNS = ["name", "country", "source_url"] as const;

/** The website cell as a site root, or the reason it cannot be used. */
export function seedWebsite(raw: string, firmName: string | null = null): { website: string } | { reason: string } {
  const cleaned = cleanWebsite(raw, firmName);
  if (cleaned.ok) return { website: cleaned.website };
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return { reason: websiteRejection(withScheme, firmName) ?? "not a firm's own web address (an email, profile or social address?)" };
}

/**
 * Plans the import of seed rows (first row = header: name, country, source_url, and an
 * optional website). Rows whose normalized name is already in the database or earlier in the
 * file are skipped; a saved firm with no website gets the file's website.
 */
export function planImport(rows: string[][], existing: ReadonlyMap<string, ExistingFirm>): ImportPlan {
  const plan: ImportPlan = { toInsert: [], duplicatesInDatabase: [], duplicatesInFile: [], websiteFills: [], invalid: [], warnings: [] };
  if (rows.length === 0) throw new Error("the file is empty");
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const missing = REQUIRED_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0) throw new Error(`missing column(s): ${missing.join(", ")}. The first line must be: name,country,source_url`);
  const col = (name: (typeof REQUIRED_COLUMNS)[number]) => header.indexOf(name);
  const websiteCol = header.indexOf("website");

  const kept = new Map<string, SeedRow>();
  const filled = new Set<string>();
  rows.slice(1).forEach((fields, i) => {
    const line = i + 2;
    const name = (fields[col("name")] ?? "").trim();
    const country = (fields[col("country")] ?? "").trim().toUpperCase();
    const rawUrl = (fields[col("source_url")] ?? "").trim();
    if (!name) return plan.invalid.push({ line, reason: "no name" });
    if (!/^[A-Z]{2}$/.test(country)) return plan.invalid.push({ line, reason: `country "${country}" is not a 2-letter code` });
    const normalizedName = normalizeName(name);
    if (!normalizedName) return plan.invalid.push({ line, reason: "name has no letters or digits" });

    let sourceUrl: string | null = null;
    if (rawUrl) {
      try {
        const u = new URL(rawUrl);
        if (u.protocol === "http:" || u.protocol === "https:") sourceUrl = rawUrl;
      } catch {
        // handled below
      }
      if (!sourceUrl) plan.warnings.push({ line, message: `source_url "${rawUrl}" is not a web address; saved without it` });
    }

    let website: string | null = null;
    const rawWebsite = websiteCol >= 0 ? (fields[websiteCol] ?? "").trim() : "";
    if (rawWebsite) {
      const result = seedWebsite(rawWebsite, name);
      if ("website" in result) website = result.website;
      else plan.warnings.push({ line, message: `website "${rawWebsite}" not used: ${result.reason}; saved without it` });
    }

    const row: SeedRow = { line, name, normalizedName, country, sourceUrl, website };
    const saved = existing.get(normalizedName);
    const earlier = kept.get(normalizedName);
    if (saved) {
      plan.duplicatesInDatabase.push(row);
      if (website && saved.website === null && !filled.has(saved.id)) {
        filled.add(saved.id);
        plan.websiteFills.push({ id: saved.id, name, website });
      }
    } else if (earlier) {
      plan.duplicatesInFile.push(row);
      if (!earlier.website && website) earlier.website = website;
    } else {
      kept.set(normalizedName, row);
      plan.toInsert.push(row);
    }
  });
  return plan;
}

// --- Country filter ----------------------------------------------------------

/** True when a firm is based in, or invests in, one of the countries (null list = all). */
export function matchesCountries(
  firm: { country: string | null; invests_in: string[] | null },
  countries: readonly CountryCode[] | null,
): boolean {
  if (!countries) return true;
  if (firm.country && (countries as readonly string[]).includes(firm.country)) return true;
  return (firm.invests_in ?? []).some((c) => (countries as readonly string[]).includes(c));
}

// --- Export ----------------------------------------------------------------

export interface VcFirmRow {
  name: string;
  country: string | null;
  invests_in: string[] | null;
  stages: string[] | null;
  focus: string[] | null;
  website: string | null;
  linkedin_url: string | null;
  contact_url: string | null;
  last_investment: string | null;
  check_status: CheckStatus;
  check_reason: string | null;
  check_evidence: unknown;
  checked_at: string | null;
}

export const EXPORT_HEADER = [
  "name", "country", "invests in", "stages", "focus", "website", "LinkedIn", "contact page",
  "last investment", "check status", "confirmed by", "reason", "evidence URL", "checked date",
];

const STATUS_ORDER: Record<CheckStatus, number> = { confirmed: 0, needs_review: 1, unchecked: 2 };
const COUNTRY_ORDER = new Map<string, number>(COUNTRIES.map((c, i) => [c.code, i]));

function evidenceUrl(evidence: unknown): string | null {
  if (typeof evidence === "object" && evidence !== null && "evidence_url" in evidence) {
    const url = (evidence as { evidence_url: unknown }).evidence_url;
    return typeof url === "string" ? url : null;
  }
  return null;
}

/** "SEC record" or "Firm website" for a confirmed firm; empty otherwise. */
export function confirmedBy(firm: Pick<VcFirmRow, "check_status" | "check_evidence">): string {
  if (firm.check_status !== "confirmed") return "";
  const kind = typeof firm.check_evidence === "object" && firm.check_evidence !== null
    ? (firm.check_evidence as { kind?: unknown }).kind
    : undefined;
  return kind === "sec_adv" ? "SEC record" : "Firm website";
}

/** Export rows: confirmed first, then needs_review, then unchecked; then country order, then name. */
export function buildExportRows(firms: readonly VcFirmRow[]): string[][] {
  const sorted = [...firms].sort(
    (a, b) =>
      STATUS_ORDER[a.check_status] - STATUS_ORDER[b.check_status] ||
      (COUNTRY_ORDER.get(a.country ?? "") ?? 99) - (COUNTRY_ORDER.get(b.country ?? "") ?? 99) ||
      a.name.localeCompare(b.name),
  );
  const list = (v: string[] | null) => (v && v.length > 0 ? v.join("; ") : "");
  return [
    EXPORT_HEADER,
    ...sorted.map((f) => [
      f.name,
      f.country ?? "",
      list(f.invests_in),
      list(f.stages),
      list(f.focus),
      f.website ?? "",
      f.linkedin_url ?? "",
      f.contact_url ?? "",
      f.last_investment ?? "",
      f.check_status,
      confirmedBy(f),
      f.check_reason ?? "",
      evidenceUrl(f.check_evidence) ?? "",
      f.checked_at ? f.checked_at.slice(0, 10) : "",
    ]),
  ];
}
