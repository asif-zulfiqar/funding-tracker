-- Funding tracker: initial schema.
-- Run this first, then 20261223000200_row_level_security.sql.
-- Allowed values in the check constraints must match shared/constants.ts.
-- Columns are nullable wherever a source may not say the value: never fill them with a guess.
-- Needs Postgres 15 or later (for "unique nulls not distinct"). New Supabase projects qualify.

-- Articles collected from news sites, before and after the AI reads them.
create table public.raw_articles (
  id           uuid primary key default gen_random_uuid(),
  url          text not null,
  source       text not null,
  title        text,
  text         text,
  published_at timestamptz,
  status       text not null default 'pending',
  created_at   timestamptz not null default now(),
  constraint raw_articles_url_key unique (url),
  constraint raw_articles_url_check check (url ~* '^https?://'),
  constraint raw_articles_source_check check (btrim(source) <> ''),
  constraint raw_articles_status_check
    check (status in ('pending', 'processed', 'skipped', 'failed'))
);

create index raw_articles_status_idx on public.raw_articles (status);
create index raw_articles_source_idx on public.raw_articles (source);

-- Startups. normalized_name is the de-duplication key (e.g. lower case, no "Inc", no punctuation).
create table public.startups (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  normalized_name text not null,
  website         text,
  country         text,
  city            text,
  category        text,
  description     text,
  created_at      timestamptz not null default now(),
  constraint startups_normalized_name_key unique (normalized_name),
  constraint startups_name_check check (btrim(name) <> ''),
  constraint startups_normalized_name_check check (btrim(normalized_name) <> ''),
  constraint startups_country_check
    check (country in ('PK', 'AE', 'SA', 'QA', 'US', 'GB', 'CA', 'AU')),
  constraint startups_category_check check (category in ('ai', 'voice_ai'))
);

create index startups_country_idx on public.startups (country);
create index startups_category_idx on public.startups (category);

-- Funding rounds. Every round must be linked to at least one article in round_sources.
-- amount is null when the round size was not disclosed.
create table public.funding_rounds (
  id           uuid primary key default gen_random_uuid(),
  startup_id   uuid not null references public.startups (id) on delete cascade,
  amount       numeric(16, 2),
  currency     text,
  stage        text,
  announced_at date,
  status       text not null default 'unverified',
  created_at   timestamptz not null default now(),
  -- One round per startup, stage and date. Nulls count as equal, so a second
  -- "unknown stage, unknown date" round for the same startup is also blocked.
  constraint funding_rounds_startup_stage_date_key
    unique nulls not distinct (startup_id, stage, announced_at),
  constraint funding_rounds_amount_check check (amount > 0),
  constraint funding_rounds_currency_check check (currency ~ '^[A-Z]{3}$'),
  constraint funding_rounds_amount_currency_check check (amount is null or currency is not null),
  constraint funding_rounds_stage_check check (stage in ('pre_seed', 'seed')),
  constraint funding_rounds_status_check
    check (status in ('unverified', 'verified', 'rejected'))
);

-- startup_id is already covered by the unique constraint above (it is the first column).
create index funding_rounds_stage_idx on public.funding_rounds (stage);
create index funding_rounds_announced_at_idx on public.funding_rounds (announced_at);
create index funding_rounds_status_idx on public.funding_rounds (status);

-- Investors (funds, angels, others). country is any ISO 3166-1 alpha-2 code.
create table public.investors (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  normalized_name text not null,
  type            text,
  country         text,
  created_at      timestamptz not null default now(),
  constraint investors_normalized_name_key unique (normalized_name),
  constraint investors_name_check check (btrim(name) <> ''),
  constraint investors_normalized_name_check check (btrim(normalized_name) <> ''),
  constraint investors_type_check check (type in ('vc', 'angel', 'other')),
  constraint investors_country_check check (country ~ '^[A-Z]{2}$')
);

create index investors_country_idx on public.investors (country);

-- Which investors took part in which round.
create table public.round_investors (
  round_id    uuid not null references public.funding_rounds (id) on delete cascade,
  investor_id uuid not null references public.investors (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (round_id, investor_id)
);

create index round_investors_investor_id_idx on public.round_investors (investor_id);

-- Which articles a round was found in. Deleting an article that is still a
-- round's source is blocked, so a round never silently loses its source.
create table public.round_sources (
  round_id   uuid not null references public.funding_rounds (id) on delete cascade,
  article_id uuid not null references public.raw_articles (id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (round_id, article_id)
);

create index round_sources_article_id_idx on public.round_sources (article_id);

-- Where each crawl stopped, so a stopped run can resume.
create table public.crawl_progress (
  source     text primary key,
  last_page  integer not null default 0,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint crawl_progress_source_check check (btrim(source) <> ''),
  constraint crawl_progress_last_page_check check (last_page >= 0)
);
