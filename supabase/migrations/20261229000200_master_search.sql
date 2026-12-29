-- Quick search and filter menus for the four master tables (20261229000100_master_lists.sql).
-- Adds indexes, one read-only view per table and one read-only function. It changes no data and
-- no table columns. Safe to run twice. Logged-in users only; anonymous visitors get nothing.
--
-- The views add only what the dashboard filters and sorts by:
--   search_text   the texts of the search box; must stay the same expression as its index
--   *_key, *_list the values of the menus; an empty value is 'Not stated'
--   *_rank        the default order

begin;

create extension if not exists pg_trgm with schema extensions;
-- Finds gin_trgm_ops wherever pg_trgm is installed. For this transaction only.
set local search_path = public, extensions;

-- 1. Views. security_invoker: the reader's own rights and row level security apply.

drop view if exists public.master_investors;
create view public.master_investors with (security_invoker = true) as
select t.*,
  coalesce(t.name, '') || ' ' || coalesce(t.other_names, '') || ' ' || coalesce(t.website, '') || ' ' ||
    coalesce(t.contact_people, '') || ' ' || coalesce(t.emails, '') as search_text,
  coalesce(t.category, 'Not stated') as category_key,
  case
    when t.country is null then 'Not stated'
    when t.country in ('USA (United States)', 'United States (Usa)') then 'United States'
    when t.country = 'UK (United Kingdom)' or t.country like '%, United Kingdom' then 'United Kingdom'
    else t.country
  end as country_key,
  coalesce(string_to_array(t.stages, ', '), array['Not stated']) as stage_list,
  coalesce(string_to_array(t.sources, '; '), array['Not stated']) as source_list,
  coalesce(t.fit_status, 'Not stated') as fit_key,
  case t.fit_status when 'Fit' then 1 when 'Likely' then 2 when 'Review' then 3 when 'Not fit' then 5 else 4 end as fit_rank
from public.all_investors t;

drop view if exists public.master_people;
create view public.master_people with (security_invoker = true) as
select t.*,
  coalesce(t.name, '') || ' ' || coalesce(t.role, '') || ' ' || coalesce(t.firm, '') || ' ' ||
    coalesce(t.other_firms, '') || ' ' || coalesce(t.emails, '') as search_text,
  coalesce(t.firm, '') || ' ' || coalesce(t.other_firms, '') as firm_text,
  coalesce(t.category, 'Not stated') as category_key,
  case
    when t.country is null then 'Not stated'
    when t.country in ('USA (United States)', 'United States (Usa)') then 'United States'
    when t.country = 'UK (United Kingdom)' or t.country like '%, United Kingdom' then 'United Kingdom'
    else t.country
  end as country_key,
  coalesce(string_to_array(t.stages, ', '), array['Not stated']) as stage_list,
  coalesce(string_to_array(t.sources, '; '), array['Not stated']) as source_list,
  case t.category when 'Angel investor' then 1 else 2 end as kind_rank
from public.all_people t;

drop view if exists public.master_companies;
create view public.master_companies with (security_invoker = true) as
select t.*,
  coalesce(t.name, '') || ' ' || coalesce(t.website, '') || ' ' || coalesce(t.city, '') || ' ' ||
    coalesce(t.emails, '') as search_text,
  case
    when t.country is null then 'Not stated'
    when t.country in ('USA (United States)', 'United States (Usa)') then 'United States'
    when t.country = 'UK (United Kingdom)' or t.country like '%, United Kingdom' then 'United Kingdom'
    else t.country
  end as country_key,
  case t.latest_round when 'Pre-Seed' then 'Pre-seed' when 'Convertible Note' then 'Convertible note'
    else coalesce(t.latest_round, 'Not stated') end as round_key,
  coalesce(string_to_array(t.sources, '; '), array['Not stated']) as source_list
from public.all_companies t;

drop view if exists public.master_programs;
create view public.master_programs with (security_invoker = true) as
select t.*,
  coalesce(t.name, '') || ' ' || coalesce(t.provider, '') || ' ' || coalesce(t.offer, '') || ' ' ||
    coalesce(t.who_can_apply, '') as search_text,
  coalesce(string_to_array(t.type, ', '), array['Not stated']) as type_list,
  coalesce(string_to_array(t.sources, '; '), array['Not stated']) as source_list,
  -- "Rolling", "Annual" or "Not listed" is not a date.
  coalesce(t.deadline ~ '[0-9]', false) as has_deadline
from public.all_programs t;

-- Supabase grants new views to its API roles by default: take that away, then allow reading
-- to logged-in users only.
revoke all on table public.master_investors, public.master_people, public.master_companies, public.master_programs
  from public, anon, authenticated, service_role;
grant select on table public.master_investors, public.master_people, public.master_companies, public.master_programs
  to authenticated;

-- 2. Trigram indexes for the search box and the free-text filters. all_programs has about
-- 1,000 rows: reading it whole is quicker than an index.

create index if not exists all_investors_search_idx on public.all_investors using gin ((
  coalesce(name, '') || ' ' || coalesce(other_names, '') || ' ' || coalesce(website, '') || ' ' ||
    coalesce(contact_people, '') || ' ' || coalesce(emails, '')) gin_trgm_ops);
create index if not exists all_investors_sectors_idx on public.all_investors using gin (sectors gin_trgm_ops);
-- The default order (fit_rank, times_found, name, id), so each page of a full export is quick too.
create index if not exists all_investors_order_idx on public.all_investors ((
  case fit_status when 'Fit' then 1 when 'Likely' then 2 when 'Review' then 3 when 'Not fit' then 5 else 4 end),
  times_found desc nulls last, name, id);

create index if not exists all_people_search_idx on public.all_people using gin ((
  coalesce(name, '') || ' ' || coalesce(role, '') || ' ' || coalesce(firm, '') || ' ' ||
    coalesce(other_firms, '') || ' ' || coalesce(emails, '')) gin_trgm_ops);

create index if not exists all_companies_search_idx on public.all_companies using gin ((
  coalesce(name, '') || ' ' || coalesce(website, '') || ' ' || coalesce(city, '') || ' ' ||
    coalesce(emails, '')) gin_trgm_ops);
create index if not exists all_companies_sectors_idx on public.all_companies using gin (sectors gin_trgm_ops);
create index if not exists all_companies_investors_idx on public.all_companies using gin (investors gin_trgm_ops);
create index if not exists all_companies_latest_idx on public.all_companies (latest_date desc nulls last, name, id);

-- 3. The menus of one tab: {"country": [["United States", 4993], ...], ...}, most rows first.

create or replace function public.master_menus(list text)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(m.menu, m.choices), '{}'::jsonb)
  from (
    select v.menu, jsonb_agg(jsonb_build_array(v.value, v.n) order by v.n desc, v.value) as choices
    from (
      select 'category' as menu, i.category_key as value, count(*) as n from public.master_investors i where list = 'investors' group by 2
      union all select 'country', i.country_key, count(*) from public.master_investors i where list = 'investors' group by 2
      union all select 'fit', i.fit_key, count(*) from public.master_investors i where list = 'investors' group by 2
      union all select 'stage', s.v, count(*) from public.master_investors i, unnest(i.stage_list) s(v) where list = 'investors' group by 2
      union all select 'source', s.v, count(*) from public.master_investors i, unnest(i.source_list) s(v) where list = 'investors' group by 2
      union all select 'category', p.category_key, count(*) from public.master_people p where list = 'people' group by 2
      union all select 'country', p.country_key, count(*) from public.master_people p where list = 'people' group by 2
      union all select 'stage', s.v, count(*) from public.master_people p, unnest(p.stage_list) s(v) where list = 'people' group by 2
      union all select 'source', s.v, count(*) from public.master_people p, unnest(p.source_list) s(v) where list = 'people' group by 2
      union all select 'country', c.country_key, count(*) from public.master_companies c where list = 'companies' group by 2
      union all select 'round', c.round_key, count(*) from public.master_companies c where list = 'companies' group by 2
      union all select 'source', s.v, count(*) from public.master_companies c, unnest(c.source_list) s(v) where list = 'companies' group by 2
      union all select 'type', s.v, count(*) from public.master_programs g, unnest(g.type_list) s(v) where list = 'programs' group by 2
      union all select 'source', s.v, count(*) from public.master_programs g, unnest(g.source_list) s(v) where list = 'programs' group by 2
    ) v
    group by v.menu
  ) m
$$;
revoke all on function public.master_menus(text) from public, anon, authenticated, service_role;
grant execute on function public.master_menus(text) to authenticated;

commit;

-- Lets the API see the new views and function at once.
notify pgrst, 'reload schema';
