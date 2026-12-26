// Row shapes of the database tables, as returned by Supabase.
// Keep in step with supabase/migrations. A null means "the source did not say".

import type {
  AiFocus,
  ArticleStatus,
  B2b,
  Category,
  CheckStatus,
  CountryCode,
  FitStatus,
  GeoScope,
  InvestorStage,
  InvestorType,
  ResourceType,
  ReviewStatus,
  RoundStatus,
  Stage,
  TaskStatus,
  VoiceAi,
} from "./constants.ts";

/** ISO 8601 timestamp string, e.g. "2026-12-23T10:00:00+00:00". */
type Timestamp = string;
/** ISO date string, e.g. "2026-12-23". */
type DateString = string;

export interface RawArticle {
  id: string;
  url: string;
  source: string;
  title: string | null;
  text: string | null;
  published_at: Timestamp | null;
  status: ArticleStatus;
  created_at: Timestamp;
}

export interface Startup {
  id: string;
  name: string;
  normalized_name: string;
  website: string | null;
  country: CountryCode | null;
  city: string | null;
  category: Category | null;
  description: string | null;
  created_at: Timestamp;
}

export interface FundingRound {
  id: string;
  startup_id: string;
  /** Postgres numeric; Supabase returns it as a number. */
  amount: number | null;
  /** ISO 4217 code, e.g. "USD". */
  currency: string | null;
  stage: Stage | null;
  announced_at: DateString | null;
  status: RoundStatus;
  created_at: Timestamp;
}

export interface Investor {
  id: string;
  name: string;
  normalized_name: string;
  type: InvestorType | null;
  /** ISO 3166-1 alpha-2 code; any country, not only the ones in scope. */
  country: string | null;
  website: string | null;
  stages: InvestorStage[] | null;
  /** Sectors or themes as the source states them, e.g. ["AI", "fintech"]. */
  focus: string[] | null;
  source_url: string | null;
  status: ReviewStatus;
  /** Countries it invests in (ISO 3166-1 alpha-2), as stated by a source. */
  invests_in: string[] | null;
  /** Only when linked on the firm's own website. */
  linkedin_url: string | null;
  contact_url: string | null;
  portfolio_url: string | null;
  last_investment: string | null;
  check_status: CheckStatus;
  check_reason: string | null;
  /** Pages fetched and the verified quotes behind each answer. */
  check_evidence: unknown;
  checked_at: Timestamp | null;
  voice_ai: VoiceAi;
  /** Voice AI startups it backed, from deals or its own website. */
  voice_startups: string[] | null;
  /** Deals and website matches behind voice_ai, plus one note per website scan. */
  voice_evidence: unknown;
  voice_checked_at: Timestamp | null;
  /** From data/early-stage-investors.csv (npm run import:early). */
  early_startups: string[] | null;
  early_deal_count: number | null;
  last_early_deal: string | null;
  sector_note: string | null;
  /** From the investor's own website (npm run qualify). */
  geo_scope: GeoScope | null;
  geo_note: string | null;
  b2b: B2b | null;
  ai_focus: AiFocus | null;
  apply_url: string | null;
  fit_status: FitStatus;
  fit_reason: string | null;
  /** Pages read, verified quotes, dropped answers and the checks behind fit_status. */
  fit_evidence: unknown;
  fit_checked_at: Timestamp | null;
  /** From investor directories. Public professional names only, never an email or phone. */
  contact_names: string[] | null;
  verticals: string[] | null;
  check_size: string | null;
  leads_rounds: string | null;
  cold_investments: string | null;
  founder_notes: string | null;
  directory_source: string[] | null;
  directory_data: unknown;
  created_at: Timestamp;
}

export interface RoundInvestor {
  round_id: string;
  investor_id: string;
  created_at: Timestamp;
}

export interface RoundSource {
  round_id: string;
  article_id: string;
  created_at: Timestamp;
}

export interface CrawlProgress {
  source: string;
  last_page: number;
  updated_at: Timestamp;
  created_at: Timestamp;
}

export interface Resource {
  id: string;
  type: ResourceType;
  name: string;
  normalized_name: string;
  provider: string | null;
  /** null means global. */
  country: CountryCode | null;
  url: string | null;
  /** Amount as the source states it, never converted. */
  amount_text: string | null;
  /** null: the source does not say. */
  takes_equity: boolean | null;
  description: string | null;
  eligibility: string | null;
  /** Deadline as the source states it, e.g. "2027-01-31" or "rolling". */
  deadline: string | null;
  source_url: string;
  status: ReviewStatus;
  created_at: Timestamp;
}

export interface CollectTask {
  task_key: string;
  status: TaskStatus;
  searches_used: number;
  tokens_used: number;
  error: string | null;
  finished_at: Timestamp | null;
  created_at: Timestamp;
}

export interface ModelUsageRow {
  model: string;
  tokens_used: number;
  searches_used: number;
  exhausted_at: Timestamp | null;
  updated_at: Timestamp;
  created_at: Timestamp;
}
