-- The dashboard on the owner's database: a search table, one read-only view for each tab, the saved
-- menu counts, and refresh_database(), which npm run import:database calls at the end.
-- Run after 20261230000200_owner_database.sql. Safe to run twice.
-- It takes a second and fills nothing: run npm run refresh:database right after it. The lists are
-- filled one by one there, because the SQL editor stops a query that takes long.
--
-- It changes nothing in the tables db_firms ... db_investor_checks, nor in the older tables.
-- Logged-in users can only read; anonymous visitors get nothing.

begin;

create extension if not exists pg_trgm with schema extensions;
-- Finds gin_trgm_ops wherever pg_trgm is installed. For this transaction only.
set local search_path = public, extensions;

-- 1. The search table: one short row for each record of the seven lists, with only what the
-- dashboard filters, sorts and shows for all lists together. It is a copy, filled only by
-- refresh_database(). An empty value is 'Not stated' in the columns the menus use.

create table if not exists public.db_records (
  record_table    text not null check (record_table in ('db_firms', 'db_angels', 'db_companies', 'db_grants', 'db_accelerators', 'db_loans', 'db_perks')),
  record_id       integer not null,
  record_type     text not null,
  name            text not null,
  -- Shown on the tabs All and Fit List, as in the owner's file.
  provider        text,
  type            text,
  country         text,
  stage           text,
  industries      text,
  amount          text,
  website         text,
  linkedin        text,
  emails          text, -- every address found in the record's contact columns
  -- For the filters.
  type_list       text[] not null, -- fund type; accelerator or incubator
  kind_list       text[] not null, -- grant, loan or perk type
  country_list    text[] not null, -- where it is based
  eligible_list   text[] not null, -- countries that can apply (grants, loans, perks)
  stage_list      text[] not null, -- stages an investor or accelerator backs
  round_list      text[] not null, -- a company's funding stage; a grant's startup stage
  industry_list   text[] not null,
  category_list   text[] not null, -- a perk's product category
  equity          text not null,
  referral        text not null,
  funding_date    date,
  has_website     boolean not null,
  has_email       boolean not null,
  has_linkedin    boolean not null,
  has_deadline    boolean not null, -- a date or a time, not "Rolling" or "Varies"
  -- Our findings, from db_investor_checks.
  fit_status      text not null,
  ai              text not null,
  b2b             text not null,
  geography       text not null,
  voice_ai        text not null,
  leads           text not null,
  has_early_deals text not null,
  check_status    text not null,
  requirements    boolean not null,
  -- For the order and the search box.
  fit_rank        smallint not null, -- 1 Fit, 2 Likely, 3 Review, 4 none, 5 Not fit
  no_email        boolean not null,
  search_text     text not null,
  primary key (record_table, record_id)
);
alter table public.db_records enable row level security;
revoke all on table public.db_records from public, anon, authenticated;
grant select on table public.db_records to authenticated;
grant all on table public.db_records to service_role;
drop policy if exists "Logged-in users can read" on public.db_records;
create policy "Logged-in users can read" on public.db_records for select to authenticated using (true);

-- The default orders: read straight from the index, so a page does not sort the whole list.
create index if not exists db_records_order on public.db_records (record_table, fit_rank, no_email, name, record_id);
create index if not exists db_records_order_all on public.db_records (fit_rank, no_email, name, record_table, record_id);
create index if not exists db_records_order_date on public.db_records (funding_date desc nulls last, no_email, name, record_id) where record_table = 'db_companies';
create index if not exists db_records_search on public.db_records using gin (search_text gin_trgm_ops);

-- The menu values with their number of rows, for each tab: {"country": [["United States", 12], ...], ...}
create table if not exists public.db_saved_menus (
  list     text primary key,
  menus    jsonb not null,
  saved_at timestamptz not null default now()
);
alter table public.db_saved_menus enable row level security;
revoke all on table public.db_saved_menus from public, anon, authenticated;
grant select on table public.db_saved_menus to authenticated;
grant all on table public.db_saved_menus to service_role;
drop policy if exists "Logged-in users can read" on public.db_saved_menus;
create policy "Logged-in users can read" on public.db_saved_menus for select to authenticated using (true);

-- 2. Reading the texts.

-- "VC Firm, Private Equity" -> {"Private Equity","VC Firm"}; empty -> {"Not stated"}. A comma inside
-- brackets does not split. Notes such as "(conflicting)" are left out, and spellings that differ
-- only in capitals become one. as_country also leaves out every note in brackets and writes "US",
-- "UK" and "UAE" in full.
create or replace function public.db_split(value text, as_country boolean default false)
returns text[]
language sql immutable parallel safe
as $$
  select coalesce(array_agg(distinct v.v), array['Not stated'])
  from (
    select case
      when as_country then case p.p
        when 'US' then 'United States' when 'USA' then 'United States' when 'US only' then 'United States'
        when 'UK' then 'United Kingdom' when 'UAE' then 'United Arab Emirates' when 'Korea' then 'South Korea' when 'Worldwide' then 'Global'
        else p.p end
      else case p.p
        when 'Pre-seed' then 'Pre-Seed' when 'Fintech' then 'FinTech' when 'Deeptech' then 'DeepTech' when 'Cleantech' then 'CleanTech' when 'Medtech' then 'MedTech'
        else p.p end
      end as v
    from (
      select btrim(s.s) as p from unnest(string_to_array(value, ',')) as s(s) where value not like '%(%'
      union all
      select btrim(regexp_replace(s.s, case when as_country then '\s*\([^()]*\)\s*$' else '\s*\((conflicting|not stated which)\)' end, '', 'g'))
      from regexp_split_to_table(value, ',\s*(?![^()]*\))') as s(s) where value like '%(%'
    ) p
    where p.p <> ''
  ) v
$$;

-- Every email address in the text, each once, in the order they are written; null when there is none.
create or replace function public.db_emails(value text)
returns text
language sql immutable parallel safe
as $$
  select string_agg(e.email, ', ' order by e.n)
  from (
    select (array_agg(m.m[1] order by m.n))[1] as email, min(m.n) as n
    from regexp_matches(value, '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+', 'g') with ordinality as m(m, n)
    group by lower(m.m[1])
  ) e
$$;
revoke all on function public.db_split(text, boolean), public.db_emails(text) from public, anon, authenticated;
grant execute on function public.db_split(text, boolean), public.db_emails(text) to service_role;

-- 3. Filling it. refresh_database() does everything and returns the number of records in each tab.
-- The import calls its two parts instead, one list at a time, so that no request takes long:
--   refresh_database_list(list)  the search table; null = all seven lists
--   refresh_database_menus()     the menu counts, after the last list
-- Only rows that changed are written. Readers see the old rows until a part is done.

create or replace function public.refresh_database_list(only_list text default null)
returns bigint
language plpgsql volatile security invoker
set search_path = ''
set statement_timeout = '180s'
as $$
declare
  written bigint;
begin
  -- One refresh at a time.
  lock table public.db_records in share row exclusive mode;

  delete from public.db_records r
  where (only_list is null or r.record_table = only_list) and not exists (
    select 1 from (
      select 'db_firms' as t, id from public.db_firms union all select 'db_angels', id from public.db_angels
      union all select 'db_companies', id from public.db_companies union all select 'db_grants', id from public.db_grants
      union all select 'db_accelerators', id from public.db_accelerators union all select 'db_loans', id from public.db_loans
      union all select 'db_perks', id from public.db_perks
    ) k where k.t = r.record_table and k.id = r.record_id
  );

  with source as (
    select 'db_firms' as record_table, id as record_id, 'Investment Firm' as record_type, investor_name as name, null::text as provider, fund_type as type,
      country, fund_stage as stage, fund_focus as industries, check_size as amount, website, linkedin,
      concat_ws(' ', general_email, partner_emails, decision_maker_contact_details) as contacts,
      fund_type, null::text as kind, null::text as eligible, fund_stage as backs, null::text as round, null::text as category,
      null::text as equity, null::text as referral, null::text as funded, null::text as deadline,
      concat_ws(' ', partner_names, decision_maker_names, city, state) as more
    from public.db_firms where only_list is null or only_list = 'db_firms'
    union all
    select 'db_angels', id, 'Angel Investor', investor_name, affiliated_firms, fund_type,
      country, fund_stage, fund_focus, check_size, website, linkedin,
      concat_ws(' ', general_email, partner_emails, decision_maker_contact_details),
      fund_type, null, null, fund_stage, null, null, null, null, null, null,
      concat_ws(' ', partner_names, nullif(decision_maker_names, investor_name), city, state)
    from public.db_angels where only_list is null or only_list = 'db_angels'
    union all
    select 'db_companies', id, 'Company / Startup', company_name, null, null,
      country, funding_stage_or_status, industries, total_funding, website, linkedin, email,
      null, null, null, null, funding_stage_or_status, null, null, null, last_funding_date, null,
      concat_ws(' ', founders_and_key_people, location)
    from public.db_companies where only_list is null or only_list = 'db_companies'
    union all
    select 'db_grants', id, 'Startup Grant', grant_name, provider, grant_type,
      provider_country, startup_stage, industries, amount, website, social_links, contact_details,
      null, grant_type, eligible_countries, null, startup_stage, null, equity_taken, null, null, deadline,
      concat_ws(' ', contact_names, eligible_countries)
    from public.db_grants where only_list is null or only_list = 'db_grants'
    union all
    select 'db_accelerators', id, 'Incubator / Accelerator', program_name, run_by, type,
      country, startup_stage, industries, investment_amount, website, social_links, contact_details,
      type, null, eligible_countries, startup_stage, null, null, equity_taken, null, null, deadline,
      concat_ws(' ', partner_or_team_names, city, state)
    from public.db_accelerators where only_list is null or only_list = 'db_accelerators'
    union all
    select 'db_loans', id, 'Loan / Credit Line', loan_name, provider, loan_type,
      provider_country, null, industries, loan_amount, website, social_links, contact_details,
      null, loan_type, eligible_countries, null, null, null, null, null, null, null,
      concat_ws(' ', contact_names, eligible_countries)
    from public.db_loans where only_list is null or only_list = 'db_loans'
    union all
    select 'db_perks', id, 'Perk / Credit', offer_name, provider, perk_type,
      null, startup_stage, product_category, coalesce(value, what_you_get), website, social_links, contact_details,
      null, perk_type, eligible_countries, null, startup_stage, product_category, null, investor_or_partner_referral_needed, null, deadline,
      concat_ws(' ', what_you_get, eligible_countries)
    from public.db_perks where only_list is null or only_list = 'db_perks'
  ),
  -- The same texts come back thousands of times: each is split once. Doing it row by row takes minutes.
  splits as materialized (
    select d.value, d.as_country, public.db_split(d.value, d.as_country) as list
    from (
      select x.value, x.as_country
      from source s
      cross join lateral (values (s.fund_type, false), (s.kind, false), (s.country, true), (s.eligible, true), (s.backs, false), (s.round, false), (s.industries, false), (s.category, false)) as x(value, as_country)
      where x.value is not null
      group by 1, 2
    ) d
  )
  insert into public.db_records as r
  select s.record_table, s.record_id, s.record_type, s.name, s.provider, s.type, s.country, s.stage, s.industries, s.amount, s.website, l.linkedin, e.emails,
    coalesce(p1.list, none.list), coalesce(p2.list, none.list), coalesce(p3.list, none.list), coalesce(p4.list, none.list), coalesce(p5.list, none.list),
    coalesce(p6.list, none.list), coalesce(p7.list, none.list), coalesce(p8.list, none.list),
    coalesce(s.equity, 'Not stated'), coalesce(s.referral, 'Not stated'),
    case when s.funded ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$' then s.funded::date end,
    s.website is not null, e.emails is not null, l.linkedin is not null, coalesce(s.deadline ~ '\d', false),
    coalesce(c.fit_status, 'Not stated'), coalesce(c.ai, 'Not stated'), coalesce(c.b2b, 'Not stated'), coalesce(c.geography, 'Not stated'), coalesce(c.voice_ai, 'Not stated'),
    case
      when coalesce(c.leads_rounds, 'Not stated') = 'Not stated' then 'Not stated'
      when c.leads_rounds ~* '^(yes|we lead)' then 'Yes' when c.leads_rounds ~* '^no\M' then 'No' else 'Other answer' end,
    case when c.id is null then 'Not stated' when c.early_deals > 0 then 'Yes' else 'No' end,
    coalesce(c.check_status, 'Not stated'), coalesce(c.meets_requirements, false),
    case c.fit_status when 'Fit' then 1 when 'Likely' then 2 when 'Review' then 3 when 'Not fit' then 5 else 4 end, e.emails is null,
    concat_ws(' ', s.name, s.provider, s.website, e.emails, s.type, s.country, s.more, s.industries)
  from source s
  left join public.db_investor_checks c on c.record_table = s.record_table and c.record_id = s.record_id
  left join splits p1 on p1.value = s.fund_type and not p1.as_country
  left join splits p2 on p2.value = s.kind and not p2.as_country
  left join splits p3 on p3.value = s.country and p3.as_country
  left join splits p4 on p4.value = s.eligible and p4.as_country
  left join splits p5 on p5.value = s.backs and not p5.as_country
  left join splits p6 on p6.value = s.round and not p6.as_country
  left join splits p7 on p7.value = s.industries and not p7.as_country
  left join splits p8 on p8.value = s.category and not p8.as_country
  cross join (select array['Not stated'] as list) none
  cross join lateral (select case when s.contacts like '%@%' then public.db_emails(s.contacts) end as emails) e
  cross join lateral (
    -- Investors and companies have a column of their own; the other lists hold it among their social links.
    select case when s.record_table in ('db_firms', 'db_angels', 'db_companies') then s.linkedin
      else substring(s.linkedin from '(?i)https?://(?:[a-z0-9-]+\.)*linkedin\.com/[^\s,]+') end as linkedin
  ) l
  on conflict (record_table, record_id) do update set
    record_type = excluded.record_type, name = excluded.name, provider = excluded.provider, type = excluded.type, country = excluded.country, stage = excluded.stage,
    industries = excluded.industries, amount = excluded.amount, website = excluded.website, linkedin = excluded.linkedin, emails = excluded.emails,
    type_list = excluded.type_list, kind_list = excluded.kind_list, country_list = excluded.country_list, eligible_list = excluded.eligible_list,
    stage_list = excluded.stage_list, round_list = excluded.round_list, industry_list = excluded.industry_list, category_list = excluded.category_list,
    equity = excluded.equity, referral = excluded.referral, funding_date = excluded.funding_date,
    has_website = excluded.has_website, has_email = excluded.has_email, has_linkedin = excluded.has_linkedin, has_deadline = excluded.has_deadline,
    fit_status = excluded.fit_status, ai = excluded.ai, b2b = excluded.b2b, geography = excluded.geography, voice_ai = excluded.voice_ai, leads = excluded.leads,
    has_early_deals = excluded.has_early_deals, check_status = excluded.check_status, requirements = excluded.requirements,
    fit_rank = excluded.fit_rank, no_email = excluded.no_email, search_text = excluded.search_text
  where r is distinct from excluded;
  get diagnostics written = row_count;
  return written;
end
$$;

create or replace function public.refresh_database_menus()
returns void
language plpgsql volatile security invoker
set search_path = ''
set statement_timeout = '180s'
as $$
begin
  -- Each list is counted once; All is the sum of the lists, the Fit List its Fit and Likely rows.
  delete from public.db_saved_menus;
  insert into public.db_saved_menus (list, menus)
  with counted as materialized (
    select r.record_table, r.fit_rank <= 2 as on_fit_list, x.menu, x.value, count(*) as n
    from public.db_records r
    cross join lateral (
      values ('record', r.record_type), ('equity', r.equity), ('referral', r.referral), ('fit', r.fit_status), ('ai', r.ai), ('b2b', r.b2b), ('geography', r.geography),
        ('voice', r.voice_ai), ('leads', r.leads), ('deals', r.has_early_deals), ('check', r.check_status),
        ('website', case when r.has_website then 'yes' else 'no' end), ('email', case when r.has_email then 'yes' else 'no' end),
        ('linkedin', case when r.has_linkedin then 'yes' else 'no' end), ('deadline', case when r.has_deadline then 'yes' else 'no' end)
      union all select 'type', t from unnest(r.type_list) t
      union all select 'kind', t from unnest(r.kind_list) t
      union all select 'country', t from unnest(r.country_list) t
      union all select 'eligible', t from unnest(r.eligible_list) t
      union all select 'stage', t from unnest(r.stage_list) t
      union all select 'round', t from unnest(r.round_list) t
      union all select 'industry', t from unnest(r.industry_list) t
      union all select 'category', t from unnest(r.category_list) t
    ) as x(menu, value)
    group by 1, 2, 3, 4
  ),
  summed as (
    select l.list, c.menu, c.value, sum(c.n)::bigint as n
    from counted c
    cross join lateral (values (c.record_table), ('all'), (case when c.on_fit_list then 'fit' end)) as l(list)
    where l.list is not null
    group by 1, 2, 3
  ),
  menus as (
    select s.list, s.menu, jsonb_agg(jsonb_build_array(s.value, s.n) order by s.n desc, s.value) as choices from summed s group by 1, 2
  )
  select m.list, jsonb_object_agg(m.menu, m.choices) from menus m group by 1;
end
$$;

-- The live number of records in each tab.
create or replace function public.db_tab_counts()
returns table (list text, records bigint)
language sql stable security invoker
set search_path = ''
as $$
  with counts as (
    select 'db_firms' as list, count(*) as records from public.db_firms
    union all select 'db_angels', count(*) from public.db_angels
    union all select 'db_companies', count(*) from public.db_companies
    union all select 'db_grants', count(*) from public.db_grants
    union all select 'db_accelerators', count(*) from public.db_accelerators
    union all select 'db_loans', count(*) from public.db_loans
    union all select 'db_perks', count(*) from public.db_perks
  )
  select 'fit', count(*) from public.db_investor_checks where fit_status in ('Fit', 'Likely')
  union all select 'all', sum(c.records)::bigint from counts c
  union all select c.list, c.records from counts c
$$;

create or replace function public.refresh_database()
returns table (list text, records bigint)
language plpgsql volatile security invoker
set search_path = ''
set statement_timeout = '180s'
as $$
begin
  perform public.refresh_database_list();
  perform public.refresh_database_menus();
  return query select t.list, t.records from public.db_tab_counts() t;
end
$$;

revoke all on function public.refresh_database(), public.refresh_database_list(text), public.refresh_database_menus(), public.db_tab_counts() from public, anon, authenticated;
grant execute on function public.refresh_database(), public.refresh_database_list(text), public.refresh_database_menus() to service_role;
grant execute on function public.db_tab_counts() to authenticated, service_role;

-- 4. The views, one for each tab. security_invoker: the reader's own rights and row level security
-- apply. They start from the search table and only add columns with left joins on a key, so
-- counting the matches does not read the big tables.

drop view if exists public.db_view_fit;
drop view if exists public.db_view_all;
create view public.db_view_all with (security_invoker = true) as
select r.*, c.fit_reason, c.stages_found, c.voice_ai_startups, c.leads_rounds, c.early_deals, c.meets_requirements
from public.db_records r
left join public.db_investor_checks c on c.record_table = r.record_table and c.record_id = r.record_id;

create view public.db_view_fit with (security_invoker = true) as
select * from public.db_view_all where fit_rank <= 2;

drop view if exists public.db_view_firms;
create view public.db_view_firms with (security_invoker = true) as
select r.record_id, r.name, r.emails, r.type_list, r.country_list, r.stage_list, r.has_website, r.has_email, r.has_linkedin, r.fit_status, r.ai, r.b2b, r.geography, r.voice_ai,
  r.leads, r.has_early_deals, r.check_status, r.requirements, r.fit_rank, r.no_email, r.search_text,
  c.fit_reason, c.stages_found, c.voice_ai_startups, c.leads_rounds, c.early_deals, c.meets_requirements, t.*
from public.db_records r
left join public.db_firms t on t.id = r.record_id
left join public.db_investor_checks c on c.record_table = r.record_table and c.record_id = r.record_id
where r.record_table = 'db_firms';

drop view if exists public.db_view_angels;
create view public.db_view_angels with (security_invoker = true) as
select r.record_id, r.name, r.emails, r.type_list, r.country_list, r.stage_list, r.has_website, r.has_email, r.has_linkedin, r.fit_status, r.ai, r.b2b, r.geography, r.voice_ai,
  r.leads, r.has_early_deals, r.check_status, r.requirements, r.fit_rank, r.no_email, r.search_text,
  c.fit_reason, c.stages_found, c.voice_ai_startups, c.leads_rounds, c.early_deals, c.meets_requirements, t.*
from public.db_records r
left join public.db_angels t on t.id = r.record_id
left join public.db_investor_checks c on c.record_table = r.record_table and c.record_id = r.record_id
where r.record_table = 'db_angels';

drop view if exists public.db_view_accelerators;
create view public.db_view_accelerators with (security_invoker = true) as
select r.record_id, r.name, r.emails, r.type_list, r.country_list, r.stage_list, r.industry_list, r.has_website, r.fit_status, r.ai, r.b2b, r.geography, r.voice_ai,
  r.leads, r.has_early_deals, r.check_status, r.requirements, r.fit_rank, r.no_email, r.search_text,
  c.fit_reason, c.stages_found, c.voice_ai_startups, c.leads_rounds, c.early_deals, c.meets_requirements, t.*
from public.db_records r
left join public.db_accelerators t on t.id = r.record_id
left join public.db_investor_checks c on c.record_table = r.record_table and c.record_id = r.record_id
where r.record_table = 'db_accelerators';

drop view if exists public.db_view_companies;
create view public.db_view_companies with (security_invoker = true) as
select r.record_id, r.name, r.emails, r.country_list, r.round_list, r.industry_list, r.funding_date, r.has_website, r.has_email, r.no_email, r.search_text, t.*
from public.db_records r
left join public.db_companies t on t.id = r.record_id
where r.record_table = 'db_companies';

drop view if exists public.db_view_grants;
create view public.db_view_grants with (security_invoker = true) as
select r.record_id, r.name, r.emails, r.kind_list, r.eligible_list, r.round_list, r.industry_list, r.equity, r.has_deadline, r.fit_rank, r.no_email, r.search_text, t.*
from public.db_records r
left join public.db_grants t on t.id = r.record_id
where r.record_table = 'db_grants';

drop view if exists public.db_view_loans;
create view public.db_view_loans with (security_invoker = true) as
select r.record_id, r.name, r.emails, r.kind_list, r.eligible_list, r.industry_list, r.has_website, r.fit_rank, r.no_email, r.search_text, t.*
from public.db_records r
left join public.db_loans t on t.id = r.record_id
where r.record_table = 'db_loans';

drop view if exists public.db_view_perks;
create view public.db_view_perks with (security_invoker = true) as
select r.record_id, r.name, r.emails, r.kind_list, r.category_list, r.eligible_list, r.referral, r.has_website, r.fit_rank, r.no_email, r.search_text, t.*
from public.db_records r
left join public.db_perks t on t.id = r.record_id
where r.record_table = 'db_perks';

revoke all on table public.db_view_all, public.db_view_fit, public.db_view_firms, public.db_view_angels, public.db_view_accelerators, public.db_view_companies,
  public.db_view_grants, public.db_view_loans, public.db_view_perks from public, anon, authenticated, service_role;
grant select on table public.db_view_all, public.db_view_fit, public.db_view_firms, public.db_view_angels, public.db_view_accelerators, public.db_view_companies,
  public.db_view_grants, public.db_view_loans, public.db_view_perks to authenticated;

-- 5. AI use, instead of the older table model_usage: the zero-cost limit for each model holds over
-- the dashboard ("Ask with AI") and every script. The totals so far are copied, as long as the
-- older table is there. Logged-in users can read it, and can only add through save_ai_usage(),
-- which never lowers a total.

create table if not exists public.db_ai_usage (
  model         text primary key check (btrim(model) <> ''),
  tokens_used   bigint not null default 0 check (tokens_used >= 0),
  searches_used integer not null default 0 check (searches_used >= 0),
  -- Set when the API answered AllocationQuota.FreeTierOnly (free quota used up).
  exhausted_at  timestamptz,
  updated_at    timestamptz not null default now()
);
alter table public.db_ai_usage enable row level security;
revoke all on table public.db_ai_usage from public, anon, authenticated;
grant select on table public.db_ai_usage to authenticated;
grant all on table public.db_ai_usage to service_role;
drop policy if exists "Logged-in users can read" on public.db_ai_usage;
create policy "Logged-in users can read" on public.db_ai_usage for select to authenticated using (true);

create or replace function public.save_ai_usage(model_name text, tokens bigint, searches integer, exhausted boolean)
returns void
language sql volatile security definer
set search_path = ''
as $$
  insert into public.db_ai_usage as u (model, tokens_used, searches_used, exhausted_at)
  values (model_name, tokens, searches, case when exhausted then now() end)
  on conflict (model) do update set
    tokens_used = greatest(u.tokens_used, excluded.tokens_used), searches_used = greatest(u.searches_used, excluded.searches_used),
    exhausted_at = coalesce(u.exhausted_at, excluded.exhausted_at), updated_at = now()
$$;
revoke all on function public.save_ai_usage(text, bigint, integer, boolean) from public, anon, authenticated;
grant execute on function public.save_ai_usage(text, bigint, integer, boolean) to authenticated, service_role;

do $$
begin
  if to_regclass('public.model_usage') is not null then
    perform public.save_ai_usage(m.model, m.tokens_used, m.searches_used, m.exhausted_at is not null) from public.model_usage m;
  end if;
end
$$;

commit;

-- Lets the API see the new views and functions at once.
notify pgrst, 'reload schema';

-- The number of records in each tab.
select * from public.db_tab_counts();
