-- The "All" tab of the dashboard: the four master lists as one list. Adds one read-only view, one
-- read-only function and two small indexes. It changes no data and no table columns. Safe to run twice.
-- Run 20261229000100_master_lists.sql and 20261229000200_master_search.sql first. Logged-in users
-- only; anonymous visitors get nothing.
--
-- It reads the four views of 20261229000200, so it keeps their country names and uses their search
-- indexes. (To run 20261229000200 again later, first run: drop view public.master_all cascade; and
-- then run this file again.)
--
--   search_text   what the lists' own search indexes hold; narrows the search quickly
--   match_text    name, firm or provider, website and email: what the search box of "All" looks in,
--                 besides sectors. Everything in it must also be in search_text.

begin;

drop function if exists public.master_all_menus();
drop view if exists public.master_all;

create view public.master_all with (security_invoker = true) as
select
  'Investor'::text as record_type, 'all_investors'::text as source_table, i.id as source_id,
  i.name, i.category, null::text as firm, i.website, i.emails, i.linkedin, i.country, i.stages as stage,
  i.sectors, i.check_size as amount, i.fit_status, i.sources, i.times_found,
  i.country_key, array[i.category_key] as category_list, i.search_text,
  coalesce(i.name, '') || ' ' || coalesce(i.website, '') || ' ' || coalesce(i.emails, '') as match_text
from public.master_investors i
union all
select
  'Person / Angel'::text, 'all_people'::text, p.id,
  p.name, p.category, p.firm, p.website, p.emails, p.linkedin, p.country, p.stages,
  p.sectors, p.check_size, p.fit_status, p.sources, p.times_found,
  p.country_key, array[p.category_key],
  -- Its search index has no website; about 7,000 rows are read quickly without one.
  coalesce(p.name, '') || ' ' || coalesce(p.firm, '') || ' ' || coalesce(p.website, '') || ' ' || coalesce(p.emails, ''),
  coalesce(p.name, '') || ' ' || coalesce(p.firm, '') || ' ' || coalesce(p.website, '') || ' ' || coalesce(p.emails, '')
from public.master_people p
union all
select
  'Funded company'::text, 'all_companies'::text, c.id,
  c.name, null::text, null::text, c.website, c.emails, c.linkedin, c.country, c.latest_round,
  c.sectors, '$' || trim(to_char(c.latest_amount_usd, 'FM999,999,999,999,999')), null::text, c.sources, c.times_found,
  c.country_key, array['Not stated'::text], c.search_text,
  coalesce(c.name, '') || ' ' || coalesce(c.website, '') || ' ' || coalesce(c.emails, '')
from public.master_companies c
union all
select
  'Grant / Credit / Program'::text, 'all_programs'::text, g.id,
  g.name, g.type, g.provider, g.link, null::text, null::text, null::text, null::text,
  null::text, g.offer, null::text, g.sources, g.times_found,
  'Not stated'::text, g.type_list,
  coalesce(g.name, '') || ' ' || coalesce(g.provider, '') || ' ' || coalesce(g.link, ''),
  coalesce(g.name, '') || ' ' || coalesce(g.provider, '') || ' ' || coalesce(g.link, '')
from public.master_programs g;

-- Supabase grants new views to its API roles by default: take that away, then allow reading
-- to logged-in users only.
revoke all on table public.master_all from public, anon, authenticated, service_role;
grant select on table public.master_all to authenticated;

-- The menus of the tab, in the same form as master_menus.
create function public.master_all_menus()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  -- Reads the lists once: every combination with its number of rows, then one menu at a time.
  with grouped as materialized (
    select a.record_type, a.country_key, a.category_list, count(*) as n
    from public.master_all a
    group by 1, 2, 3
  )
  select coalesce(jsonb_object_agg(m.menu, m.choices), '{}'::jsonb)
  from (
    select v.menu, jsonb_agg(jsonb_build_array(v.value, v.n) order by v.n desc, v.value) as choices
    from (
      select 'record' as menu, g.record_type as value, sum(g.n) as n from grouped g group by 2
      union all select 'country', g.country_key, sum(g.n) from grouped g group by 2
      union all select 'category', s.v, sum(g.n) from grouped g, unnest(g.category_list) s(v) group by 2
    ) v
    group by v.menu
  ) m
$$;
revoke all on function public.master_all_menus() from public, anon, authenticated, service_role;
grant execute on function public.master_all_menus() to authenticated;

-- The default order (times_found, name, then list and id), so that the first page and every page of a
-- full export are quick. The two smaller lists are sorted quickly enough without one.
create index if not exists all_investors_found_idx on public.all_investors (times_found desc nulls last, name, id);
create index if not exists all_companies_found_idx on public.all_companies (times_found desc nulls last, name, id);

commit;

-- Lets the API see the new view and function at once.
notify pgrst, 'reload schema';
