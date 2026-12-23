// Row shapes of the database tables, as returned by Supabase.
// Keep in step with supabase/migrations. A null means "the source did not say".

import type {
  ArticleStatus,
  Category,
  CountryCode,
  InvestorType,
  RoundStatus,
  Stage,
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
