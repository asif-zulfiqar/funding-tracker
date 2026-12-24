// Values shared by the dashboard (src/) and the collection scripts (scripts/).
// The database check constraints in supabase/migrations must allow the same values.
// If you change a list here, add a migration that changes the matching constraint.

/** Countries in scope, as ISO 3166-1 alpha-2 codes (stored in startups.country), in run order. */
export const COUNTRIES = [
  { code: "PK", name: "Pakistan" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "QA", name: "Qatar" },
  { code: "SA", name: "Saudi Arabia" },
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

/** Review status of funding rounds, investors and resources. Everything collected starts unverified. */
export const REVIEW_STATUSES = ["unverified", "verified", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const ROUND_STATUSES = REVIEW_STATUSES;
export type RoundStatus = ReviewStatus;

export const INVESTOR_TYPES = ["vc", "angel", "other"] as const;
export type InvestorType = (typeof INVESTOR_TYPES)[number];

/** Stages an investor says it invests in (stored in investors.stages). */
export const INVESTOR_STAGES = ["pre_seed", "seed", "series_a", "series_b", "growth"] as const;
export type InvestorStage = (typeof INVESTOR_STAGES)[number];

/** Kinds of founder resources (stored in resources.type). */
export const RESOURCE_TYPES = ["directory", "accelerator", "incubator", "grant", "credit"] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

/** Result of npm run verify for a VC firm (stored in investors.check_status). */
export const CHECK_STATUSES = ["unchecked", "confirmed", "needs_review"] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

/** Whether a VC firm invests in Voice AI (stored in investors.voice_ai). */
export const VOICE_AI_VALUES = ["yes", "not_found", "not_checked"] as const;
export type VoiceAi = (typeof VOICE_AI_VALUES)[number];

export const TASK_STATUSES = ["pending", "running", "done", "failed"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Look back exactly this many months from today for funding rounds. */
export const LOOKBACK_MONTHS = 3;

/** Every table in the public schema. */
export const TABLES = [
  "raw_articles",
  "startups",
  "funding_rounds",
  "investors",
  "round_investors",
  "round_sources",
  "crawl_progress",
  "resources",
  "collect_tasks",
  "model_usage",
] as const;
export type TableName = (typeof TABLES)[number];
