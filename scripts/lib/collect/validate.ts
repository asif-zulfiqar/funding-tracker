// Checks each item the model returned. An item is kept only if its source URL is one of
// the sources that search returned and its fields pass the accuracy rules. Unknown values
// become null; nothing is guessed or converted.

import {
  COUNTRIES,
  INVESTOR_STAGES,
  type Category,
  type CountryCode,
  type InvestorStage,
  type InvestorType,
  type ResourceType,
  type Stage,
} from "../../../shared/constants.ts";
import { isPlainObject } from "./json.ts";
import { normalizeName } from "./names.ts";
import { isInSources, type SourceSet } from "./sources.ts";

export type Validation<T> =
  | { ok: true; value: T; warnings: string[] }
  | { ok: false; reason: string };

export interface ValidationContext {
  sources: SourceSet;
  /** Inclusive dates, "YYYY-MM-DD". */
  lookback: { from: string; to: string };
  /** The task's country; null for global tasks. */
  country: CountryCode | null;
}

export interface StartupCandidate {
  name: string;
  normalizedName: string;
  website: string | null;
  /** null when the source gives only an ambiguous city. */
  country: CountryCode | null;
  city: string | null;
  description: string | null;
  category: Category;
  stage: Stage;
  amount: number | null;
  currency: string | null;
  announcedAt: string;
  investors: { name: string; normalizedName: string; type: InvestorType | null }[];
  sourceUrl: string;
}

export interface InvestorCandidate {
  name: string;
  normalizedName: string;
  type: InvestorType;
  website: string | null;
  country: string | null;
  /** Countries the source says it invests in, ISO 3166-1 alpha-2. */
  investsIn: string[] | null;
  stages: InvestorStage[] | null;
  focus: string[] | null;
  sourceUrl: string;
}

export interface ResourceCandidate {
  type: ResourceType;
  name: string;
  normalizedName: string;
  provider: string | null;
  country: CountryCode | null;
  url: string | null;
  amountText: string | null;
  takesEquity: boolean | null;
  description: string | null;
  eligibility: string | null;
  deadline: string | null;
  sourceUrl: string;
}

// --- Field helpers ---------------------------------------------------------

const COUNTRY_CODES = new Set<string>(COUNTRIES.map((c) => c.code));
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/;

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t && t.toLowerCase() !== "null" && t.toLowerCase() !== "unknown" ? t : null;
}

function httpUrl(value: unknown): string | null {
  const t = text(value);
  if (!t) return null;
  try {
    const u = new URL(t);
    return u.protocol === "http:" || u.protocol === "https:" ? t : null;
  } catch {
    return null;
  }
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function stringList(value: unknown, max = 15): string[] | null {
  if (!Array.isArray(value)) return null;
  const list = [...new Set(value.map(text).filter((v): v is string => v !== null))].slice(0, max);
  return list.length > 0 ? list : null;
}

export function normalizeStage(value: unknown): Stage | null {
  const t = text(value)?.toLowerCase().replace(/[\s_-]+/g, "");
  if (t === "preseed") return "pre_seed";
  if (t === "seed") return "seed";
  return null;
}

function investorStages(value: unknown): InvestorStage[] | null {
  if (!Array.isArray(value)) return null;
  const known = new Set<string>(INVESTOR_STAGES);
  const stages = value
    .map((v) => text(v)?.toLowerCase().replace(/[\s-]+/g, "_").replace(/^preseed$/, "pre_seed"))
    .filter((v): v is InvestorStage => v !== undefined && known.has(v));
  return stages.length > 0 ? [...new Set(stages)] : null;
}

/** A list of ISO 3166-1 alpha-2 codes; anything else is dropped. */
export function countryCodes(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const codes = value.map((v) => text(v)?.toUpperCase()).filter((v): v is string => !!v && /^[A-Z]{2}$/.test(v));
  return codes.length > 0 ? [...new Set(codes)] : null;
}

function investorType(value: unknown): InvestorType | null {
  const t = text(value)?.toLowerCase();
  return t === "vc" || t === "angel" || t === "other" ? t : null;
}

/** Shared check: name present and source URL is one of the search sources. */
function checkNameAndSource(
  raw: Record<string, unknown>,
  nameKey: string,
  sources: SourceSet,
): { ok: true; name: string; sourceUrl: string } | { ok: false; reason: string } {
  const name = text(raw[nameKey]);
  if (!name) return { ok: false, reason: "missing name" };
  const sourceUrl = httpUrl(raw.source_url);
  if (!sourceUrl) return { ok: false, reason: "missing or invalid source_url" };
  if (!isInSources(sourceUrl, sources)) return { ok: false, reason: "source_url not in search sources" };
  return { ok: true, name, sourceUrl };
}

// --- Startups --------------------------------------------------------------

export function validateStartup(
  raw: unknown,
  ctx: ValidationContext,
  category: Category,
): Validation<StartupCandidate> {
  if (!isPlainObject(raw)) return { ok: false, reason: "item is not an object" };
  const base = checkNameAndSource(raw, "startup_name", ctx.sources);
  if (!base.ok) return base;

  const stage = normalizeStage(raw.stage);
  if (!stage) return { ok: false, reason: "stage is not pre-seed or seed" };

  const announcedAt = text(raw.announced_at);
  if (!announcedAt || !isValidDate(announcedAt)) return { ok: false, reason: "missing or invalid announced_at" };
  if (announcedAt < ctx.lookback.from || announcedAt > ctx.lookback.to) {
    return { ok: false, reason: "announced_at outside lookback" };
  }

  // The prompt allows the country of a stated city, and null when the city name is ambiguous.
  const country = text(raw.country_code)?.toUpperCase() ?? null;
  const city = text(raw.city);
  if (!country && !city) return { ok: false, reason: "no location stated" };
  if (country && country !== ctx.country) return { ok: false, reason: "country does not match task" };

  const warnings: string[] = [];
  if (!country) warnings.push("city stated but country unknown; saved with country null");
  let amount: number | null = null;
  if (typeof raw.amount === "number" && Number.isFinite(raw.amount) && raw.amount > 0) amount = raw.amount;
  else if (raw.amount !== null && raw.amount !== undefined) warnings.push("amount was not a positive number; set to null");
  const currencyText = text(raw.currency)?.toUpperCase() ?? null;
  const currency = currencyText && /^[A-Z]{3}$/.test(currencyText) ? currencyText : null;
  if (amount !== null && currency === null) {
    amount = null;
    warnings.push("amount without a currency code; amount set to null");
  }

  const investors: StartupCandidate["investors"] = [];
  if (Array.isArray(raw.investors)) {
    for (const inv of raw.investors) {
      const name = isPlainObject(inv) ? text(inv.name) : text(inv);
      if (!name || EMAIL_RE.test(name)) continue;
      const normalized = normalizeName(name);
      if (!normalized || investors.some((i) => i.normalizedName === normalized)) continue;
      investors.push({ name, normalizedName: normalized, type: isPlainObject(inv) ? investorType(inv.type) : null });
    }
  }

  const normalizedName = normalizeName(base.name);
  if (!normalizedName) return { ok: false, reason: "missing name" };

  return {
    ok: true,
    warnings,
    value: {
      name: base.name,
      normalizedName,
      website: httpUrl(raw.website),
      country: country as CountryCode | null,
      city,
      description: text(raw.description),
      category,
      stage,
      amount,
      currency: amount === null ? null : currency,
      announcedAt,
      investors,
      sourceUrl: base.sourceUrl,
    },
  };
}

// --- Investors (VC firms and angels) ---------------------------------------

export function validateInvestor(
  raw: unknown,
  ctx: ValidationContext,
  type: "vc" | "angel",
): Validation<InvestorCandidate> {
  if (!isPlainObject(raw)) return { ok: false, reason: "item is not an object" };
  const base = checkNameAndSource(raw, "name", ctx.sources);
  if (!base.ok) return base;
  if (EMAIL_RE.test(base.name)) return { ok: false, reason: "name contains an email address" };

  const warnings: string[] = [];
  // Public professional details only: drop any field that holds an email or phone number.
  const clean = (value: string | null): string | null => {
    if (value && (EMAIL_RE.test(value) || PHONE_RE.test(value))) {
      warnings.push("contact details removed");
      return null;
    }
    return value;
  };

  const country = text(raw.country_code)?.toUpperCase() ?? null;
  const focus = stringList(raw.focus)?.map(clean).filter((v): v is string => v !== null) ?? null;
  const normalizedName = normalizeName(base.name);
  if (!normalizedName) return { ok: false, reason: "missing name" };

  return {
    ok: true,
    warnings,
    value: {
      name: base.name,
      normalizedName,
      type,
      website: clean(httpUrl(raw.website)),
      country: country && /^[A-Z]{2}$/.test(country) ? country : null,
      investsIn: countryCodes(raw.invests_in),
      stages: investorStages(raw.stages),
      focus: focus && focus.length > 0 ? focus : null,
      sourceUrl: base.sourceUrl,
    },
  };
}

// --- Resources -------------------------------------------------------------

export function validateResource(
  raw: unknown,
  ctx: ValidationContext,
  allowedTypes: readonly ResourceType[],
): Validation<ResourceCandidate> {
  if (!isPlainObject(raw)) return { ok: false, reason: "item is not an object" };
  const base = checkNameAndSource(raw, "name", ctx.sources);
  if (!base.ok) return base;

  // The task decides the type; the model only picks when the task allows several.
  const statedType = text(raw.type)?.toLowerCase() ?? null;
  let type: ResourceType | null = null;
  if (statedType && (allowedTypes as readonly string[]).includes(statedType)) type = statedType as ResourceType;
  else if (!statedType && allowedTypes.length === 1) type = allowedTypes[0];
  if (!type) return { ok: false, reason: "resource type not allowed for this task" };

  const countryText = text(raw.country_code)?.toUpperCase() ?? null;
  if (countryText && !COUNTRY_CODES.has(countryText)) return { ok: false, reason: "country out of scope" };
  if (countryText && ctx.country && countryText !== ctx.country) {
    return { ok: false, reason: "country does not match task" };
  }

  const normalizedName = normalizeName(base.name);
  if (!normalizedName) return { ok: false, reason: "missing name" };

  return {
    ok: true,
    warnings: [],
    value: {
      type,
      name: base.name,
      normalizedName,
      provider: text(raw.provider),
      country: (countryText as CountryCode | null) ?? null,
      url: httpUrl(raw.url),
      amountText: text(raw.amount_text),
      takesEquity: typeof raw.takes_equity === "boolean" ? raw.takes_equity : null,
      description: text(raw.description),
      eligibility: text(raw.eligibility),
      deadline: text(raw.deadline),
      sourceUrl: base.sourceUrl,
    },
  };
}
