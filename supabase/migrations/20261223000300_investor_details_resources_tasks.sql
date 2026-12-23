-- Funding tracker: investor details, resources and collection tasks.
-- Run after 20261223000200_row_level_security.sql.
-- Allowed values in the check constraints must match shared/constants.ts.
-- Columns are nullable wherever a source may not say the value: never fill them with a guess.

-- 1. More details on investors (VC firms and angels found by search).
--    stages and focus are lists; an empty or null list means the source did not say.
--    No personal email or phone is ever stored.
alter table public.investors
  add column website    text,
  add column stages     text[],
  add column focus      text[],
  add column source_url text,
  add column status     text not null default 'unverified';

alter table public.investors
  add constraint investors_stages_check
    check (stages <@ array['pre_seed', 'seed', 'series_a', 'series_b', 'growth']::text[]),
  add constraint investors_website_check check (website ~* '^https?://'),
  add constraint investors_source_url_check check (source_url ~* '^https?://'),
  add constraint investors_status_check
    check (status in ('unverified', 'verified', 'rejected'));

create index investors_type_idx on public.investors (type);
create index investors_status_idx on public.investors (status);

-- 2. Resources for founders: investor directories, accelerators, incubators,
--    grants and other zero-equity funding, and startup credits.
--    country null means the resource is global.
create table public.resources (
  id              uuid primary key default gen_random_uuid(),
  type            text not null,
  name            text not null,
  normalized_name text not null,
  provider        text,
  country         text,
  url             text,
  amount_text     text, -- as the source states it, e.g. "up to $100,000 in credits"
  takes_equity    boolean, -- null: the source does not say
  description     text,
  eligibility     text,
  deadline        text, -- as the source states it, e.g. "2027-01-31" or "rolling"
  source_url      text not null,
  status          text not null default 'unverified',
  created_at      timestamptz not null default now(),
  -- One resource per type, name and country. Two global (null country) rows with
  -- the same type and name also count as duplicates.
  constraint resources_type_name_country_key
    unique nulls not distinct (type, normalized_name, country),
  constraint resources_type_check
    check (type in ('directory', 'accelerator', 'incubator', 'grant', 'credit')),
  constraint resources_name_check check (btrim(name) <> ''),
  constraint resources_normalized_name_check check (btrim(normalized_name) <> ''),
  constraint resources_country_check
    check (country in ('PK', 'AE', 'SA', 'QA', 'US', 'GB', 'CA', 'AU')),
  constraint resources_url_check check (url ~* '^https?://'),
  constraint resources_source_url_check check (source_url ~* '^https?://'),
  constraint resources_status_check
    check (status in ('unverified', 'verified', 'rejected'))
);

create index resources_type_idx on public.resources (type);
create index resources_country_idx on public.resources (country);
create index resources_status_idx on public.resources (status);

-- 3. Collection tasks, so a stopped run can resume and skip finished tasks.
create table public.collect_tasks (
  task_key      text primary key, -- e.g. "startups:AE:voice_ai:2026-12"
  status        text not null default 'pending',
  searches_used integer not null default 0,
  tokens_used   integer not null default 0,
  error         text,
  finished_at   timestamptz,
  created_at    timestamptz not null default now(),
  constraint collect_tasks_task_key_check check (btrim(task_key) <> ''),
  constraint collect_tasks_status_check
    check (status in ('pending', 'running', 'done', 'failed')),
  constraint collect_tasks_searches_used_check check (searches_used >= 0),
  constraint collect_tasks_tokens_used_check check (tokens_used >= 0)
);

create index collect_tasks_status_idx on public.collect_tasks (status);

-- 4. Same access rules as the other tables: logged-in users read and edit,
--    anonymous visitors get nothing, the scripts' secret key bypasses RLS.
alter table public.resources     enable row level security;
alter table public.collect_tasks enable row level security;

revoke all on table public.resources, public.collect_tasks from anon;

grant select, insert, update, delete on table public.resources, public.collect_tasks
  to authenticated;

grant all on table public.resources, public.collect_tasks to service_role;

create policy "Logged-in users can read and edit"
  on public.resources for all to authenticated using (true) with check (true);

create policy "Logged-in users can read and edit"
  on public.collect_tasks for all to authenticated using (true) with check (true);
