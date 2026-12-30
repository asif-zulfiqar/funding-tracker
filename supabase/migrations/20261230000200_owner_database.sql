-- The owner's database, 30 December 2026: seven lists, one table for each sheet of his file.
-- Every column is text and holds exactly what the file says. Loaded by npm run import:database.
-- Logged-in users can only read; only the secret key can write. Nothing for anon.
-- Safe to run twice. It does not touch the older tables.

-- Investment Firms: 38,276 rows
create table if not exists public.db_firms (
  id integer primary key,
  investor_name text not null,
  fund_type text,
  website text,
  fund_focus text,
  fund_stage text,
  partner_names text,
  partner_emails text,
  portfolio_companies text,
  country text,
  state text,
  city text,
  countries_they_invest_in text,
  check_size text,
  number_of_investments text,
  latest_investment_size text,
  latest_startup_invested_in text,
  latest_investment_date text,
  number_of_exits_or_ipos text,
  description_and_notes text,
  founding_year text,
  decision_maker_names text,
  decision_maker_contact_details text,
  general_email text,
  phone text,
  linkedin text,
  twitter text,
  facebook text,
  other_social_links text,
  eligibility_criteria text,
  application_link text,
  also_listed_in text,
  connected_records text,
  connected_records_continued text
);
alter table public.db_firms enable row level security;
revoke all on table public.db_firms from public, anon, authenticated;
grant select on table public.db_firms to authenticated;
grant all on table public.db_firms to service_role;
drop policy if exists "Logged-in users can read" on public.db_firms;
create policy "Logged-in users can read" on public.db_firms for select to authenticated using (true);

-- Angel Investors: 4,785 rows
create table if not exists public.db_angels (
  id integer primary key,
  investor_name text not null,
  fund_type text,
  affiliated_firms text,
  role_at_each_firm text,
  website text,
  fund_focus text,
  fund_stage text,
  partner_names text,
  partner_emails text,
  portfolio_companies text,
  country text,
  state text,
  city text,
  countries_they_invest_in text,
  check_size text,
  number_of_investments text,
  latest_investment_size text,
  latest_startup_invested_in text,
  latest_investment_date text,
  number_of_exits_or_ipos text,
  description_and_notes text,
  founding_year text,
  decision_maker_names text,
  decision_maker_contact_details text,
  general_email text,
  phone text,
  linkedin text,
  twitter text,
  facebook text,
  other_social_links text,
  eligibility_criteria text,
  application_link text,
  also_listed_in text,
  connected_records text
);
alter table public.db_angels enable row level security;
revoke all on table public.db_angels from public, anon, authenticated;
grant select on table public.db_angels to authenticated;
grant all on table public.db_angels to service_role;
drop policy if exists "Logged-in users can read" on public.db_angels;
create policy "Logged-in users can read" on public.db_angels for select to authenticated using (true);

-- Companies & Startups: 30,212 rows
create table if not exists public.db_companies (
  id integer primary key,
  company_name text not null,
  website text,
  industries text,
  funding_stage_or_status text,
  short_description text,
  full_description text,
  founded_year text,
  last_funding_date text,
  total_funding text,
  investors text,
  founders_and_key_people text,
  twitter text,
  linkedin text,
  facebook text,
  other_social_links text,
  email text,
  phone text,
  location text,
  country text,
  also_listed_in text,
  connected_records text,
  connected_records_continued text
);
alter table public.db_companies enable row level security;
revoke all on table public.db_companies from public, anon, authenticated;
grant select on table public.db_companies to authenticated;
grant all on table public.db_companies to service_role;
drop policy if exists "Logged-in users can read" on public.db_companies;
create policy "Logged-in users can read" on public.db_companies for select to authenticated using (true);

-- Startup Grants: 559 rows
create table if not exists public.db_grants (
  id integer primary key,
  grant_name text not null,
  provider text,
  grant_type text,
  website text,
  industries text,
  startup_stage text,
  amount text,
  equity_taken text,
  eligible_countries text,
  eligibility_criteria text,
  opening_date text,
  deadline text,
  status text,
  description_and_notes text,
  past_winners text,
  contact_names text,
  contact_details text,
  social_links text,
  provider_country text,
  application_link text,
  also_listed_in text,
  connected_records text
);
alter table public.db_grants enable row level security;
revoke all on table public.db_grants from public, anon, authenticated;
grant select on table public.db_grants to authenticated;
grant all on table public.db_grants to service_role;
drop policy if exists "Logged-in users can read" on public.db_grants;
create policy "Logged-in users can read" on public.db_grants for select to authenticated using (true);

-- Incubators & Accelerators: 1,627 rows
create table if not exists public.db_accelerators (
  id integer primary key,
  program_name text not null,
  run_by text,
  type text,
  website text,
  industries text,
  startup_stage text,
  investment_amount text,
  equity_taken text,
  program_fee text,
  program_length text,
  in_person_or_remote text,
  benefits text,
  portfolio_companies text,
  number_of_investments text,
  number_of_exits_or_ipos text,
  country text,
  state text,
  city text,
  eligible_countries text,
  eligibility_criteria text,
  opening_date text,
  deadline text,
  description_and_notes text,
  founding_year text,
  partner_or_team_names text,
  contact_details text,
  social_links text,
  application_link text,
  also_listed_in text,
  connected_records text,
  connected_records_continued text
);
alter table public.db_accelerators enable row level security;
revoke all on table public.db_accelerators from public, anon, authenticated;
grant select on table public.db_accelerators to authenticated;
grant all on table public.db_accelerators to service_role;
drop policy if exists "Logged-in users can read" on public.db_accelerators;
create policy "Logged-in users can read" on public.db_accelerators for select to authenticated using (true);

-- Loans & Credit Lines: 1,861 rows
create table if not exists public.db_loans (
  id integer primary key,
  loan_name text not null,
  provider text,
  loan_type text,
  website text,
  loan_amount text,
  interest_rate_or_fee text,
  repayment_period text,
  collateral_or_guarantor text,
  time_to_receive_money text,
  industries text,
  eligible_countries text,
  eligibility_criteria text,
  documents_needed text,
  description_and_notes text,
  contact_names text,
  contact_details text,
  social_links text,
  provider_country text,
  application_link text,
  also_listed_in text,
  connected_records text
);
alter table public.db_loans enable row level security;
revoke all on table public.db_loans from public, anon, authenticated;
grant select on table public.db_loans to authenticated;
grant all on table public.db_loans to service_role;
drop policy if exists "Logged-in users can read" on public.db_loans;
create policy "Logged-in users can read" on public.db_loans for select to authenticated using (true);

-- Perks & Credits: 949 rows
create table if not exists public.db_perks (
  id integer primary key,
  offer_name text not null,
  provider text,
  perk_type text,
  website text,
  product_category text,
  what_you_get text,
  value text,
  offer_length text,
  startup_stage text,
  investor_or_partner_referral_needed text,
  eligible_countries text,
  eligibility_criteria text,
  deadline text,
  description_and_notes text,
  contact_details text,
  social_links text,
  application_link text,
  also_listed_in text,
  connected_records text
);
alter table public.db_perks enable row level security;
revoke all on table public.db_perks from public, anon, authenticated;
grant select on table public.db_perks to authenticated;
grant all on table public.db_perks to service_role;
drop policy if exists "Logged-in users can read" on public.db_perks;
create policy "Logged-in users can read" on public.db_perks for select to authenticated using (true);

-- What we found out ourselves about the investors above: fit status, AI, B2B, geography, voice AI.
-- The owner's file has none of this. One row for each investor that was matched with certainty.
create table if not exists public.db_investor_checks (
  id integer primary key,
  record_table text not null check (record_table in ('db_firms', 'db_angels', 'db_accelerators')),
  record_id integer not null,
  record_name text not null,
  fit_status text not null check (fit_status in ('Fit', 'Likely', 'Review', 'Not fit', 'Unchecked')),
  fit_reason text,
  ai text,
  b2b text,
  geography text,
  stages_found text,
  voice_ai text,
  voice_ai_startups text,
  leads_rounds text,
  early_deals integer not null default 0,
  check_status text,
  meets_requirements boolean not null default false,
  matched_by text not null,
  old_name text,
  unique (record_table, record_id)
);
alter table public.db_investor_checks enable row level security;
revoke all on table public.db_investor_checks from public, anon, authenticated;
grant select on table public.db_investor_checks to authenticated;
grant all on table public.db_investor_checks to service_role;
drop policy if exists "Logged-in users can read" on public.db_investor_checks;
create policy "Logged-in users can read" on public.db_investor_checks for select to authenticated using (true);
