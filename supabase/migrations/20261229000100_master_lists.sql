-- LeapsDev master lists, duplicates removed. Safe to run twice.
-- Logged-in dashboard users can read; only the import script (secret key) can write.

create table if not exists public.all_investors (
  id integer primary key,
  name text not null,
  category text,
  other_categories text,
  website text,
  other_websites text,
  linkedin text,
  twitter text,
  country text,
  location text,
  stages text,
  sectors text,
  check_size text,
  invests_in text,
  leads_rounds text,
  description text,
  portfolio text,
  fund_raises text,
  co_investors text,
  contact_people text,
  emails text,
  deals_count integer,
  last_deal text,
  founded text,
  fit_status text,
  fit_reason text,
  apply_link text,
  accepts_pakistan text,
  notes text,
  other_names text,
  sources text,
  times_found integer,
  imported_at timestamptz not null default now()
);
create index if not exists all_investors_name_idx on public.all_investors (lower(name));
alter table public.all_investors enable row level security;
revoke all on table public.all_investors from public, anon, authenticated;
grant select on table public.all_investors to authenticated;
grant all on table public.all_investors to service_role;
drop policy if exists "Logged-in users can read" on public.all_investors;
create policy "Logged-in users can read" on public.all_investors for select to authenticated using (true);

create table if not exists public.all_people (
  id integer primary key,
  name text not null,
  category text,
  role text,
  firm text,
  other_firms text,
  linkedin text,
  twitter text,
  website text,
  emails text,
  country text,
  location text,
  stages text,
  sectors text,
  check_size text,
  invests_in text,
  leads_rounds text,
  portfolio text,
  description text,
  notes text,
  fit_status text,
  sources text,
  times_found integer,
  imported_at timestamptz not null default now()
);
create index if not exists all_people_name_idx on public.all_people (lower(name));
alter table public.all_people enable row level security;
revoke all on table public.all_people from public, anon, authenticated;
grant select on table public.all_people to authenticated;
grant all on table public.all_people to service_role;
drop policy if exists "Logged-in users can read" on public.all_people;
create policy "Logged-in users can read" on public.all_people for select to authenticated using (true);

create table if not exists public.all_companies (
  id integer primary key,
  name text not null,
  website text,
  country text,
  city text,
  sectors text,
  founded text,
  rounds_count integer,
  latest_round text,
  latest_date text,
  latest_amount_usd numeric,
  total_raised_usd numeric,
  investors text,
  all_rounds text,
  description text,
  linkedin text,
  twitter text,
  emails text,
  proof_link text,
  sources text,
  times_found integer,
  imported_at timestamptz not null default now()
);
create index if not exists all_companies_name_idx on public.all_companies (lower(name));
alter table public.all_companies enable row level security;
revoke all on table public.all_companies from public, anon, authenticated;
grant select on table public.all_companies to authenticated;
grant all on table public.all_companies to service_role;
drop policy if exists "Logged-in users can read" on public.all_companies;
create policy "Logged-in users can read" on public.all_companies for select to authenticated using (true);

create table if not exists public.all_programs (
  id integer primary key,
  name text not null,
  provider text,
  type text,
  offer text,
  value_usd text,
  who_can_apply text,
  where_available text,
  deadline text,
  equity_taken text,
  link text,
  notes text,
  sources text,
  times_found integer,
  imported_at timestamptz not null default now()
);
create index if not exists all_programs_name_idx on public.all_programs (lower(name));
alter table public.all_programs enable row level security;
revoke all on table public.all_programs from public, anon, authenticated;
grant select on table public.all_programs to authenticated;
grant all on table public.all_programs to service_role;
drop policy if exists "Logged-in users can read" on public.all_programs;
create policy "Logged-in users can read" on public.all_programs for select to authenticated using (true);
