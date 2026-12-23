// Values shared by the dashboard (src/) and the collection scripts (scripts/).
// The database check constraints in supabase/migrations must allow the same values.
// If you change a list here, add a migration that changes the matching constraint.

/** Countries in scope, as ISO 3166-1 alpha-2 codes (stored in startups.country). */
export const COUNTRIES = [
  { code: "PK", name: "Pakistan" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "SA", name: "Saudi Arabia" },
  { code: "QA", name: "Qatar" },
  { code: "US", name: "United States" },
  { code: "GB", name: "United Kingdom" },
  { code: "CA", name: "Canada" },
  { code: "AU", name: "Australia" },
] as const;
export type CountryCode = (typeof COUNTRIES)[number]["code"];

/** Funding stages in scope (stored in funding_rounds.stage). */
export const STAGES = [
  { value: "pre_seed", label: "Pre-seed" },
  { value: "seed", label: "Seed" },
] as const;
export type Stage = (typeof STAGES)[number]["value"];

/** Startup categories in scope (stored in startups.category). */
export const CATEGORIES = [
  { value: "ai", label: "AI" },
  { value: "voice_ai", label: "Voice AI" },
] as const;
export type Category = (typeof CATEGORIES)[number]["value"];

export const ARTICLE_STATUSES = ["pending", "processed", "skipped", "failed"] as const;
export type ArticleStatus = (typeof ARTICLE_STATUSES)[number];

export const ROUND_STATUSES = ["unverified", "verified", "rejected"] as const;
export type RoundStatus = (typeof ROUND_STATUSES)[number];

export const INVESTOR_TYPES = ["vc", "angel", "other"] as const;
export type InvestorType = (typeof INVESTOR_TYPES)[number];

/** How far back to look for funding rounds. */
export const LOOKBACK_MONTHS = 6;

/** Every table in the public schema. */
export const TABLES = [
  "raw_articles",
  "startups",
  "funding_rounds",
  "investors",
  "round_investors",
  "round_sources",
  "crawl_progress",
] as const;
export type TableName = (typeof TABLES)[number];
